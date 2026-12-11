// Vercel function: GET /api/inspect?url=<agent URL>
//
// Runs the code checks on the server and returns the report plus the parts of the model
// the browser needs for the AI review. The AI review itself runs in the visitor's browser
// with their own key, so no key ever reaches this server.
//
// The server fetches URLs that visitors type, so every fetch goes through a guard that
// refuses private, loopback and cloud-metadata addresses.

import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { inspect } from "../src/index.js";

const TIMEOUT_MS = 8000;

/** True for addresses a public inspector must never fetch. */
export function isPrivateAddress(address) {
  if (isIP(address) === 4) {
    const [a, b] = address.split(".").map(Number);
    return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224;
  }
  const v6 = address.toLowerCase();
  return v6 === "::1" || v6 === "::" || v6.startsWith("fc") || v6.startsWith("fd") || v6.startsWith("fe80") ||
    (v6.startsWith("::ffff:") && isPrivateAddress(v6.slice(7)));
}

/** A fetch that only reaches public https hosts. */
export function guardedFetch(fetchImpl = globalThis.fetch, resolve = lookup) {
  return async (url, init = {}) => {
    const u = new URL(url);
    if (u.protocol !== "https:") throw new Error("only https URLs can be inspected here");
    const host = u.hostname.replace(/^\[|\]$/g, "");
    const addresses = isIP(host) ? [{ address: host }] : await resolve(host, { all: true });
    if (addresses.length === 0 || addresses.some((a) => isPrivateAddress(a.address))) {
      throw new Error("that address is private or local, so it cannot be inspected here");
    }
    return fetchImpl(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) });
  };
}

/** The parts of the model the browser needs: names, text and actions, never file bodies. */
function modelForBrowser(model) {
  return {
    target: model.target,
    format: model.format,
    agents: model.agents,
    actions: model.actions,
    reach: model.reach,
    settings: { networkDescription: model.settings.networkDescription || "" },
  };
}

export default async function handler(req, res) {
  res.setHeader("cache-control", "no-store");
  const url = typeof req.query?.url === "string" ? req.query.url.trim() : "";
  if (!url) {
    res.status(400).json({ error: "Add ?url= with the agent's network URL." });
    return;
  }
  try {
    // Local development only: lets the dev server inspect sites on localhost.
    const fetchImpl = process.env.INSPECTOR_ALLOW_LOCAL === "1" ? globalThis.fetch : guardedFetch();
    const { model, report } = await inspect(url, { fetch: fetchImpl });
    // No readable manifest means there is no agent to judge; say why instead of scoring nothing.
    if (model.agents.length === 0 && model.files.length === 0) {
      const reason = model.readErrors[0]?.message || "no agent files were found";
      res.status(422).json({ error: `No agent network could be read at that address: ${reason}.` });
      return;
    }
    res.status(200).json({ report, model: modelForBrowser(model) });
  } catch (error) {
    res.status(422).json({ error: error.message });
  }
}
