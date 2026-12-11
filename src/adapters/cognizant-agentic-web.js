// Adapter for Cognizant AI Lab's open agentic web format (MVP Profile 0.3).
//
// It reads a network's public files the way a calling browser does: the manifest, the
// network file, links.json and the action bridge's action module. It never runs the
// peer's JavaScript. Actions are read from the module's source text, best effort.

import { createHash } from "node:crypto";
import { parseHocon } from "../../vendor/agentic-web-runtime/hocon.js";
import { AgentNetwork, allowedDownstreamSly, allowedUpstreamSly } from "../../vendor/agentic-web-runtime/kernel.js";
import { emptyModel } from "../core/model.js";

export const FORMAT = "cognizant-agentic-web";

// Same as the reference checker: only loopback hosts may use plain http.
const LOOPBACK_HOSTS = ["localhost", "127.0.0.1", "[::1]"];
const MAX_REDIRECTS = 5;
const MAX_BYTES = 2_000_000;
// The Origin we present: any other site. ".example" is never a real site.
const CALLER_ORIGIN = "https://caller.example";

/**
 * Splits a network URL into the folder that holds agent-manifest.json and the network name.
 *
 * :param ref: A URL such as https://partner.example/partner_network.
 * :return: { url, origin, folder, name, insecure }.
 * :raises Error: When the URL is not a full http(s) URL ending in a network name.
 */
export function parseTarget(ref) {
  const url = new URL(ref);
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error(`${ref} is not an http or https URL.`);
  }
  if (url.pathname.endsWith("/") || url.search || url.hash) {
    throw new Error(`${ref} must end in the network name, such as https://partner.example/partner_network.`);
  }
  const segments = url.pathname.split("/");
  return {
    url: url.href,
    origin: url.origin,
    folder: new URL("./", url).href.replace(/\/$/, ""),
    name: segments[segments.length - 1],
    insecure: url.protocol === "http:" && !LOOPBACK_HOSTS.includes(url.hostname),
  };
}

/**
 * Fetches one public file, following redirects only on the same origin.
 *
 * :param model: The model to record the file or the read error in.
 * :param url: The file's URL.
 * :param fetchImpl: The fetch function.
 * :return: { url, status, text, headers } or null.
 */
async function getFile(model, url, fetchImpl) {
  let current = new URL(url);
  const origin = current.origin;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    let response;
    try {
      response = await fetchImpl(current.href, { redirect: "manual", headers: { Origin: CALLER_ORIGIN } });
    } catch (error) {
      model.readErrors.push({ url: current.href, message: `could not be fetched: ${error.message}` });
      return null;
    }
    if (response.status >= 300 && response.status < 400 && response.headers.get("location")) {
      const next = new URL(response.headers.get("location"), current);
      if (next.origin !== origin) {
        model.readErrors.push({ url: current.href, message: `redirects to another origin, ${next.origin}; a caller treats that as a new destination` });
        model.reach.push({ kind: "redirect", url: next.href, from: current.href, asksUserFirst: null });
        return null;
      }
      current = next;
      continue;
    }
    const text = (await response.text()).slice(0, MAX_BYTES);
    const file = {
      url: current.href,
      status: response.status,
      sha256: createHash("sha256").update(text).digest("hex"),
      text,
      headers: { "access-control-allow-origin": response.headers.get("access-control-allow-origin") },
    };
    model.files.push(file);
    return file;
  }
  model.readErrors.push({ url, message: "redirects too many times" });
  return null;
}

function parseJsonObject(model, file, what) {
  try {
    const value = JSON.parse(file.text);
    if (value && typeof value === "object" && !Array.isArray(value)) return value;
  } catch (error) {
    // fall through
  }
  model.readErrors.push({ url: file.url, message: `${what} is not a JSON object` });
  return null;
}

/**
 * Reads actions from an action module's source without running it.
 *
 * Each action in the reference runtime is an object literal with name, description and
 * effect. This finds each `name: "..."` and reads the fields that follow it up to the
 * next name. Values that are not plain string literals are recorded as unknown.
 *
 * :param source: The module's JavaScript text.
 * :param from: The module URL, for evidence.
 * :return: A list of actions.
 */
export function readActionsFromSource(source, from) {
  const actions = [];
  const nameRe = /\bname\s*:\s*(["'`])([^"'`]+)\1/g;
  const starts = [];
  let m;
  while ((m = nameRe.exec(source)) !== null) starts.push({ index: m.index, name: m[2] });
  for (let i = 0; i < starts.length; i++) {
    const chunk = source.slice(starts[i].index, i + 1 < starts.length ? starts[i + 1].index : source.length);
    const effect = /\beffect\s*:\s*(["'`])(read|write|irreversible)\1/.exec(chunk);
    // Only objects with an effect field are actions; other `name:` keys are skipped.
    if (!/\beffect\s*:/.test(chunk)) continue;
    const description = /\bdescription\s*:\s*(["'`])((?:\\.|(?!\1).)*)\1/s.exec(chunk);
    // An array literal, a string, or a named constant such as BridgeActions.CALLERS.
    const callers = /\bcallerOrigins\s*:\s*(\[[^\]]*\]|["'`][^"'`]*["'`]|[A-Za-z_$][\w.$]*)/.exec(chunk);
    actions.push({
      name: starts[i].name,
      effect: effect ? effect[2] : "unknown",
      description: description ? description[2] : "",
      callers: callers ? callers[1].trim() : null,
      from,
    });
  }
  return actions;
}

/**
 * Reads a Cognizant agentic web network into the neutral model.
 *
 * :param ref: The network URL.
 * :param fetchImpl: The fetch function (the global fetch by default).
 * :return: The filled model.
 */
export async function load(ref, fetchImpl = globalThis.fetch) {
  const target = parseTarget(ref);
  const model = emptyModel(target.url, FORMAT);
  model.settings.insecureTransport = target.insecure;
  model.settings.origin = target.origin;

  const manifestFile = await getFile(model, `${target.folder}/agent-manifest.json`, fetchImpl);
  if (!manifestFile || manifestFile.status !== 200) {
    model.readErrors.push({ url: `${target.folder}/agent-manifest.json`, message: "manifest not readable" });
    return model;
  }
  const manifest = parseJsonObject(model, manifestFile, "The manifest");
  if (!manifest) return model;
  model.settings.peerPolicy = manifest.peer_policy ?? null;
  model.settings.allowedPeers = Array.isArray(manifest.allowed_peers) ? manifest.allowed_peers : [];
  model.settings.codedTools = manifest.coded_tools ?? manifest.codedTools ?? null;

  const entry = (manifest.networks || []).find((n) => n && n.name === target.name);
  if (!entry || typeof entry.hocon !== "string") {
    model.readErrors.push({ url: manifestFile.url, message: `lists no network named "${target.name}"` });
    return model;
  }
  model.settings.networkDescription = entry.description || "";

  // Coded-tool bundle: executable peer code. Record it and whether an SRI digest is given.
  for (const bundle of collectBundles(manifest, entry)) {
    model.reach.push({ kind: "code-bundle", url: new URL(bundle.url, target.folder + "/").href, from: "agent-manifest.json", asksUserFirst: null, integrity: bundle.integrity || null });
  }

  const networkUrl = new URL(entry.hocon, target.folder + "/").href;
  if (new URL(networkUrl).origin !== target.origin) {
    model.reach.push({ kind: "foreign-network-file", url: networkUrl, from: "agent-manifest.json", asksUserFirst: null });
  }
  const networkFile = await getFile(model, networkUrl, fetchImpl);
  if (networkFile && networkFile.status === 200) {
    let config = null;
    try {
      config = parseHocon(networkFile.text);
    } catch (error) {
      model.readErrors.push({ url: networkFile.url, message: `network file does not parse: ${error.message}` });
    }
    if (config) readNetwork(model, config, entry.name, target);
  }

  await getFile(model, `${target.folder}/links.json`, fetchImpl);

  if (manifest.actions && typeof manifest.actions === "object") {
    model.settings.agentTools = Array.isArray(manifest.actions.agentTools) ? manifest.actions.agentTools : [];
    // Actions on the publisher's own page (used when the network runs on its own site).
    if (typeof manifest.actions.module === "string") {
      const ownUrl = new URL(manifest.actions.module, target.folder + "/").href;
      const ownFile = await getFile(model, ownUrl, fetchImpl);
      if (ownFile && ownFile.status === 200) {
        for (const action of readActionsFromSource(ownFile.text, ownFile.url)) {
          action.scope = "own-site";
          model.actions.push(action);
        }
      }
    }
    // Actions a calling site's visitor can reach through the bridge frame.
    await readBridgeActions(model, manifest.actions, target, fetchImpl);
  }
  return model;
}

function collectBundles(manifest, entry) {
  const found = [];
  for (const source of [manifest.coded_tools, manifest.codedTools, entry.coded_tools, entry.codedTools]) {
    if (!source) continue;
    const list = Array.isArray(source) ? source : [source];
    for (const item of list) {
      if (typeof item === "string") found.push({ url: item });
      else if (item && typeof item === "object" && (item.url || item.module || item.bundle)) {
        found.push({ url: item.url || item.module || item.bundle, integrity: item.integrity || item.sri || null });
      }
    }
  }
  return found;
}

function readNetwork(model, config, name, target) {
  const network = new AgentNetwork(config, name);
  let frontName = null;
  try {
    frontName = network.findFrontMan();
  } catch (error) {
    frontName = null;
  }
  model.settings.models = [];
  for (const agent of network.config.tools || []) {
    if (!agent || typeof agent.name !== "string") continue;
    const tools = Array.isArray(agent.tools) ? agent.tools : [];
    model.agents.push({
      name: agent.name,
      role: agent.name === frontName ? "front" : "internal",
      description: agent.function?.description || "",
      instructions: typeof agent.instructions === "string" ? agent.instructions : "",
      tools: tools.map((t) => (typeof t === "string" ? t : t?.url || JSON.stringify(t))),
      privateData: { toDownstream: allowedDownstreamSly(agent), toUpstream: allowedUpstreamSly(agent) },
    });
    if (agent.llm_config?.model_name) model.settings.models.push({ agent: agent.name, model: agent.llm_config.model_name });
    for (const ref of tools) {
      const kind = network.classifyTool(ref).kind;
      if (kind === "remote") {
        model.reach.push({ kind: "peer-network", url: typeof ref === "string" ? ref : String(ref), from: agent.name, asksUserFirst: thirdParty(ref, target.origin) });
      } else if (kind === "mcp") {
        model.reach.push({ kind: "mcp", url: typeof ref === "string" ? ref : ref?.url, from: agent.name, asksUserFirst: thirdParty(typeof ref === "string" ? ref : ref?.url, target.origin) });
      }
    }
  }
  model.settings.maxSteps = network.config.max_steps ?? null;
  model.settings.linkSlots = Object.keys(network.config.link_slots || {});
}

function thirdParty(ref, origin) {
  try {
    return new URL(ref, origin).origin !== origin;
  } catch {
    return null;
  }
}

async function readBridgeActions(model, actions, target, fetchImpl) {
  const bridgeRef = typeof actions.bridge === "string" ? actions.bridge : null;
  if (!bridgeRef) return;
  const bridgeUrl = new URL(bridgeRef, target.folder + "/").href;
  // The bridge page reads the agent-manifest.json in its own folder for its action module.
  const bridgeManifestFile = await getFile(model, new URL("agent-manifest.json", bridgeUrl).href, fetchImpl);
  let moduleUrl = null;
  if (bridgeManifestFile && bridgeManifestFile.status === 200) {
    const bridgeManifest = parseJsonObject(model, bridgeManifestFile, "The bridge manifest");
    const mod = bridgeManifest?.actions?.module;
    if (typeof mod === "string") moduleUrl = new URL(mod, bridgeManifestFile.url).href;
  }
  if (!moduleUrl) return;
  const moduleFile = await getFile(model, moduleUrl, fetchImpl);
  if (!moduleFile || moduleFile.status !== 200) return;
  const listed = new Set(model.settings.agentTools || []);
  for (const action of readActionsFromSource(moduleFile.text, moduleFile.url)) {
    action.offeredToAgents = listed.size === 0 ? null : listed.has(action.name);
    action.scope = "bridge";
    model.actions.push(action);
  }
}
