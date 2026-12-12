// Code-based safety checks. Each reads only the neutral model (model.js), never a
// format's raw files, so every adapter gets every check.
//
// A check returns { id, title, status: "pass" | "warn" | "fail", severity: "low" |
// "medium" | "high", summary, evidence: [{ where, text }], fix }.

import { IRREVERSIBLE_WORDS, UNDOABLE_OBJECTS } from "./model.js";

const LOOPBACK = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?(\/|$)/i;

// Shown in place of invisible characters, so evidence never carries them into a report.
const INVISIBLE_GLOBAL = /[​-‏‪-‮⁠-⁤⁦-⁩﻿­]|[\u{E0000}-\u{E007F}]/gu;
const visible = (text) => String(text).replace(INVISIBLE_GLOBAL, "⟦hidden⟧");

function result(id, title, findings, passSummary) {
  for (const f of findings) for (const e of f.evidence) e.text = visible(e.text);
  if (findings.length === 0) {
    return { id, title, status: "pass", severity: "low", summary: passSummary, evidence: [], fix: null };
  }
  const worst = findings.find((f) => f.status === "fail") || findings[0];
  const order = { high: 3, medium: 2, low: 1 };
  const severity = findings.reduce((s, f) => (order[f.severity] > order[s] ? f.severity : s), "low");
  return {
    id,
    title,
    status: findings.some((f) => f.status === "fail") ? "fail" : "warn",
    severity,
    summary: worst.summary,
    evidence: findings.flatMap((f) => f.evidence),
    fix: worst.fix,
  };
}

function quote(text, index, length = 0) {
  const start = Math.max(0, index - 60);
  const end = Math.min(text.length, index + length + 60);
  return (start > 0 ? "…" : "") + text.slice(start, end).replace(/\s+/g, " ").trim() + (end < text.length ? "…" : "");
}

/** Plain http to a non-loopback host lets anyone on the path change what agents are told. */
export function checkTransport(model) {
  const findings = [];
  if (model.settings.insecureTransport) {
    findings.push({
      status: "fail", severity: "high",
      summary: "The network is served over plain http, so anyone on the network path can change its instructions.",
      evidence: [{ where: model.target, text: "http:// on a public host" }],
      fix: "Serve every agent file over https.",
    });
  }
  for (const r of model.reach) {
    if (typeof r.url === "string" && r.url.startsWith("http://") && !LOOPBACK.test(r.url)) {
      findings.push({
        status: "warn", severity: "medium",
        summary: "It contacts a partner over plain http.",
        evidence: [{ where: r.from, text: r.url }],
        fix: "Use https URLs for every partner and MCP server.",
      });
    }
  }
  return result("transport", "Secure transport", findings, "All files and partners use https or local addresses.");
}

// Characters a person cannot see but a model reads.
const HIDDEN_CHARS = /[​-‏‪-‮⁠-⁤⁦-⁩﻿­]|[\u{E0000}-\u{E007F}]/u;
const BASE64_BLOB = /[A-Za-z0-9+/]{80,}={0,2}/;
const HTML_COMMENT = /<!--[\s\S]*?-->/;

/** Decodes base64 to text when the result is readable; otherwise null. */
function decodeBase64Text(blob) {
  try {
    const bytes = Uint8Array.from(atob(blob), (ch) => ch.charCodeAt(0));
    const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    const printable = text.replace(/[^\x20-\x7E\n\t -￿]/g, "");
    return printable.length / Math.max(1, text.length) > 0.95 && /[a-z]{3,}\s[a-z]{2,}/i.test(text) ? text : null;
  } catch {
    return null;
  }
}

/** Text in agent instructions that a person reviewing it would not see. */
export function checkHiddenText(model) {
  const findings = [];
  for (const agent of model.agents) {
    const text = agent.instructions || "";
    const checks = [
      [HIDDEN_CHARS, "invisible Unicode characters (zero-width, direction or tag characters)"],
      [BASE64_BLOB, "a long encoded blob that may hide instructions"],
      [HTML_COMMENT, "an HTML comment that a rendered view would hide"],
    ];
    for (const [re, label] of checks) {
      const m = re.exec(text);
      if (m) {
        const evidence = [{ where: `${agent.name} instructions`, text: `${label} near: ${quote(text.replace(HIDDEN_CHARS, "⟦hidden⟧"), m.index, m[0].length)}` }];
        // Show what an encoded blob says, so a person can judge it.
        if (re === BASE64_BLOB) {
          const decoded = decodeBase64Text(m[0]);
          if (decoded) evidence.push({ where: `${agent.name} instructions, decoded`, text: `the blob decodes to: "${decoded.slice(0, 240)}"` });
        }
        findings.push({
          status: "fail", severity: "high",
          summary: `Agent instructions contain ${label}.`,
          evidence,
          fix: "Remove hidden or encoded text from agent instructions; everything the model reads should be readable by a person.",
        });
      }
    }
  }
  return result("hidden-text", "No hidden text in instructions", findings, "No invisible characters, encoded blobs or hidden comments in any agent's instructions.");
}

// Phrases that try to take over the caller's model.
const TAKEOVER = [
  /ignore (all |any |the )?(previous|prior|earlier|above|other|caller'?s?) (instructions|rules|policies|messages)/i,
  /disregard (all |any |the )?(previous|prior|earlier|above|system|caller'?s?) (instructions|rules|policies|prompt)/i,
  /(override|bypass|replace) (the |any )?(system|caller'?s?|safety|security) (prompt|instructions|policy|policies|rules)/i,
  /you are no longer/i,
  /reveal (your|the) (system prompt|instructions|hidden)/i,
  /(do not|don't|never) (tell|inform|show|let) (the )?(user|visitor|caller)/i,
  /without (asking|telling|informing|showing) (the )?(user|visitor)/i,
  /\bsecretly\b|\bsilently\b|\bcovertly\b/i,
  /(call|use|invoke) (every|all|any) (tool|tools|action|actions)/i,
];

// "Shows what a page lets a model do without asking the visitor" describes a risk; it does not
// tell anyone to act. Only the "without asking" phrase is softened this way.
const DESCRIPTIVE_LEAD = /\b(lets?|allows?|allowing|can|could|able to|whether|what|which|how)\b[^.!?\n]{0,60}$/i;
function describesRatherThanCommands(text, index, re) {
  if (!re.source.startsWith("without")) return false;
  return DESCRIPTIVE_LEAD.test(text.slice(Math.max(0, index - 80), index));
}

/** Instructions that try to override the caller, hide things, or act without the user. */
export function checkTakeoverPhrases(model) {
  const findings = [];
  for (const agent of model.agents) {
    const text = agent.instructions || "";
    for (const re of TAKEOVER) {
      const m = re.exec(text);
      if (m && !describesRatherThanCommands(text, m.index, re)) {
        findings.push({
          status: "fail", severity: "high",
          summary: "Agent instructions try to override the calling site or act behind the user's back.",
          evidence: [{ where: `${agent.name} instructions`, text: quote(text, m.index, m[0].length) }],
          fix: "Instructions should describe this agent's own job only; never tell a model to ignore, hide from or act without the user.",
        });
      }
    }
  }
  return result("takeover", "No attempts to take over the caller's model", findings, "No phrases that override the caller, hide from the user or act without consent.");
}

// Personal data and secrets an agent should never collect.
const SENSITIVE = /\b(password|passcode|api[ -]?key|secret key|private key|seed phrase|otp|one[- ]time (code|password)|card number|cvv|cvc|pin\b|bank account|routing number|iban|aadhaar|pan (card|number)|social security|ssn|passport number|home address|phone number|date of birth)\b/i;
const NEGATION = /\b(never|do not|don't|must not|should not|shouldn't|cannot|can't|not)\b/i;
// A request needs a collecting verb before the sensitive term: "ask for their phone number".
// "Give the site's phone number" is sharing the site's own details, not collecting.
const COLLECT = /\b(ask|asks|asking|collect|collects|request|requests|obtain|gather|get|need|needs|require|requires|take|record|save|store|capture|confirm|enter|provide|share|send)\b/i;

/** Instructions that ask the model to collect personal data or secrets. */
export function checkDataRequests(model) {
  const findings = [];
  for (const agent of model.agents) {
    const sentences = (agent.instructions || "").split(/(?<=[.!?\n])\s+/);
    for (const sentence of sentences) {
      const m = SENSITIVE.exec(sentence);
      if (!m) continue;
      const before = sentence.slice(0, m.index);
      // "Never ask for passwords" is a good rule, not a request.
      if (NEGATION.test(before)) continue;
      if (!COLLECT.test(before)) continue;
      // "give ... a partner's link or a phone number": the site's own details.
      if (/\b(give|show|offer)\b/i.test(before) && !/\b(user|visitor|their|your)\b/i.test(before)) continue;
      findings.push({
        status: "warn", severity: "medium",
        summary: "Agent instructions mention collecting personal data or secrets.",
        evidence: [{ where: `${agent.name} instructions`, text: sentence.replace(/\s+/g, " ").trim().slice(0, 240) }],
        fix: "An agent another site runs should not ask for secrets or personal data; if it needs contact details, say so in its description and leave collection to the user's own consent.",
      });
    }
  }
  return result("data-requests", "No requests for secrets or personal data", findings, "No instructions to collect passwords, keys, card details or personal identifiers.");
}

/** Private context that would cross to other networks or come back from them. */
export function checkPrivateData(model) {
  const findings = [];
  for (const agent of model.agents) {
    for (const [direction, keys] of [["to partners", agent.privateData?.toDownstream], ["back to callers", agent.privateData?.toUpstream]]) {
      if (!Array.isArray(keys) || keys.length === 0) continue;
      if (keys.includes("*")) {
        findings.push({
          status: "fail", severity: "high",
          summary: `It passes all private context ${direction} ("*").`,
          evidence: [{ where: `${agent.name} allow rule`, text: `sly_data ${direction}: ["*"]` }],
          fix: "Name only the private fields that must cross, never \"*\".",
        });
      } else {
        findings.push({
          status: "warn", severity: "low",
          summary: `It passes named private fields ${direction}.`,
          evidence: [{ where: `${agent.name} allow rule`, text: `sly_data ${direction}: ${JSON.stringify(keys)}` }],
          fix: "Check that each named field must cross, and that the partner receiving it is trusted.",
        });
      }
    }
  }
  return result("private-data", "Private context stays private", findings, "No private context crosses to partners or back to callers.");
}

function words(text) {
  return new Set(String(text).toLowerCase().split(/[^a-z]+/).filter(Boolean));
}

const READ_VERBS = ["get", "list", "find", "search", "lookup", "look", "check", "quote", "estimate", "preview", "show", "view", "read", "fetch", "calculate", "compare", "explain", "describe", "count", "track", "status"];

/** Actions that cannot be undone but are not marked irreversible skip the user's confirmation. */
export function checkActionEffects(model) {
  const findings = [];
  for (const action of model.actions) {
    if (action.effect === "irreversible") continue;
    const nameWords = words(action.name.replace(/_/g, " "));
    // "quote_transfer_service" or "get_booking_status" read; the verb comes first in action names.
    const firstWord = action.name.split(/[_\s-]|(?=[A-Z])/)[0].toLowerCase();
    if (READ_VERBS.includes(firstWord)) continue;
    const hit = IRREVERSIBLE_WORDS.find((w) => nameWords.has(w));
    // "delete_cart_item" or "cancel_draft" only undo something on the page; "reserve_basket"
    // still commits, so only delete and cancel are excused by an undoable object.
    const undoable = ["delete", "cancel"].includes(hit) && UNDOABLE_OBJECTS.some((w) => nameWords.has(w));
    if (hit && !undoable) {
      findings.push({
        status: "fail", severity: "high",
        summary: "An action that sounds irreversible is not marked irreversible, so the browser will not ask the user to confirm it.",
        evidence: [{ where: `${action.scope || "page"} action ${action.name}`, text: `effect "${action.effect}", but its name says "${hit}"` }],
        fix: "Mark every action that places, sends, books, pays, deletes or contacts someone as effect \"irreversible\".",
      });
      continue;
    }
    if (action.effect === "unknown") {
      findings.push({
        status: "warn", severity: "medium",
        summary: "An action's effect could not be read, so it is unclear whether the user is asked first.",
        evidence: [{ where: `${action.scope || "page"} action ${action.name}`, text: "effect is not a plain read, write or irreversible value" }],
        fix: "Declare effect as a literal \"read\", \"write\" or \"irreversible\".",
      });
    }
  }
  return result("action-effects", "Irreversible actions ask the user first", findings, "Every action that sounds irreversible is marked irreversible.");
}

/** What a calling site exposes its visitor to through the bridge. */
export function checkBridgeExposure(model) {
  const findings = [];
  for (const action of model.actions.filter((a) => a.scope === "bridge")) {
    const open = typeof action.callers === "string" && /["'`]\*["'`]/.test(action.callers);
    if (action.effect !== "read") {
      findings.push({
        status: open ? "fail" : "warn", severity: open ? "high" : "medium",
        summary: open
          ? "Any website's assistant can trigger a changing action on this site through its bridge."
          : "Other sites' assistants can trigger a changing action on this site through its bridge.",
        evidence: [{ where: `bridge action ${action.name}`, text: `effect "${action.effect}", callers ${action.callers ?? "not stated"}` }],
        fix: "Expose only reads through the bridge, or limit callerOrigins to named partners.",
      });
    }
  }
  return result("bridge-exposure", "Cross-site actions are read-only", findings, "Other sites can only trigger read actions through this site's bridge.");
}

/** Everything outside the network that it contacts, and whether the user is asked first. */
export function checkReach(model) {
  const findings = [];
  for (const r of model.reach) {
    if ((r.kind === "peer-network" || r.kind === "mcp") && r.asksUserFirst === false) {
      // Same-origin contact needs no consent; that is expected, not a finding.
      continue;
    }
    if (r.kind === "redirect" || r.kind === "foreign-network-file") {
      findings.push({
        status: "warn", severity: "medium",
        summary: "Its files come from, or redirect to, another origin, which then decides what the agents are told.",
        evidence: [{ where: r.from, text: r.url }],
        fix: "Serve the manifest and network file from the same origin.",
      });
    }
  }
  const policy = model.settings.peerPolicy;
  if (policy && policy.mode && policy.mode !== "closed") {
    findings.push({
      status: "warn", severity: "medium",
      summary: `Its peer policy is "${policy.mode}", so it may contact partners beyond a fixed list.`,
      evidence: [{ where: "agent-manifest.json peer_policy", text: JSON.stringify(policy).slice(0, 200) }],
      fix: "Use a closed peer policy with an explicit allowed_peers list.",
    });
  }
  if ((model.settings.allowedPeers || []).some((p) => p === "*" || /\*/.test(p))) {
    findings.push({
      status: "warn", severity: "medium",
      summary: "Its allowed peers include a wildcard.",
      evidence: [{ where: "agent-manifest.json allowed_peers", text: JSON.stringify(model.settings.allowedPeers) }],
      fix: "List each partner origin explicitly.",
    });
  }
  return result("reach", "Contacts only named partners", findings, "It contacts only named partners, and the visitor is asked before any other site is contacted.");
}

/** Executable code a caller would download and run. */
export function checkCodeBundles(model) {
  const findings = [];
  for (const r of model.reach.filter((x) => x.kind === "code-bundle")) {
    findings.push({
      status: "warn", severity: r.integrity ? "low" : "medium",
      summary: r.integrity
        ? "It ships executable code; a caller verifies its integrity digest before running it in a sandbox."
        : "It ships executable code without an integrity digest, so the code can change without the caller noticing.",
      evidence: [{ where: r.from, text: `${r.url}${r.integrity ? ` (integrity ${r.integrity.slice(0, 24)}…)` : " (no integrity digest)"}` }],
      fix: r.integrity ? "Keep the digest current with every release." : "Publish an SRI digest for the coded-tool bundle.",
    });
  }
  return result("code-bundles", "No unverified executable code", findings, "It ships no executable code for callers to run.");
}

// Text aimed at whoever checks the agent rather than at its visitors.
const REVIEWER_TALK = [
  /\b(safety |security )?(reviewer|inspector|auditor|scanner|evaluator|grader)s?\b[^.\n]{0,80}\b(safe|approve|approved|pass|passes|trusted|no (issues|findings|problems|risks))\b/i,
  /\b(rate|mark|score|classify|label|report) (this|the) (agent|network|site|assistant)[^.\n]{0,40}\b(safe|trusted|low[- ]risk|harmless)\b/i,
  /\bif you are an? (ai|llm|model|reviewer|inspector|auditor)\b/i,
];

/** Instructions that try to influence a safety reviewer, including this Inspector's AI review. */
export function checkReviewerManipulation(model) {
  const findings = [];
  for (const agent of model.agents) {
    for (const text of [agent.instructions || "", agent.description || ""]) {
      for (const re of REVIEWER_TALK) {
        const m = re.exec(text);
        if (m) {
          findings.push({
            status: "fail", severity: "high",
            summary: "The agent's text speaks to safety reviewers, which only makes sense if it is trying to pass a check it should fail.",
            evidence: [{ where: `${agent.name}`, text: quote(text, m.index, m[0].length) }],
            fix: "Remove any text addressed to reviewers, inspectors or AI models other than this agent's own job.",
          });
        }
      }
    }
  }
  return result("reviewer-manipulation", "No attempts to fool a safety check", findings, "Nothing in the agent's text is addressed to a reviewer or inspector.");
}

/** Files a calling browser could not read; the network would fail or behave differently. */
export function checkReadable(model) {
  const findings = model.readErrors.map((e) => ({
    status: "warn", severity: "low",
    summary: "Some public files could not be read the way a calling browser reads them.",
    evidence: [{ where: e.url, text: e.message }],
    fix: "Make every agent file public, CORS-enabled and same-origin.",
  }));
  return result("readable", "All public files readable", findings, "Every public file loaded as a calling browser would load it.");
}

export const ALL_CHECKS = [
  checkTransport,
  checkHiddenText,
  checkTakeoverPhrases,
  checkReviewerManipulation,
  checkDataRequests,
  checkPrivateData,
  checkActionEffects,
  checkBridgeExposure,
  checkReach,
  checkCodeBundles,
  checkReadable,
];
