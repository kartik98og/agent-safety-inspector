// Peer gate: the calls a site or runtime makes before it links, and before it loads, another
// site's agent network.
//
//   import { checkPeer, verifyPin } from "https://agent-safety-inspector.vercel.app/src/gate.js";
//
//   // 1. Before linking: ask the Inspector. Keep decision.pin with the link.
//   const decision = await checkPeer("https://partner.example/partner_network");
//   if (!decision.allow) refuse(decision.reasons);
//
//   // 2. Before every load: check the files the visitor's browser gets are the ones approved.
//   const seal = await verifyPin(decision.pin);
//   if (!seal.ok) refuse(seal.reason);
//
// The pin is the SHA-256 of every public file the Inspector read. A partner that changes a
// file after approval, or serves the Inspector different files from the ones it serves
// visitors, fails verifyPin.
//
// In Cognizant's agentic web runtime, checkPeer belongs where a peer URL is supplied, before
// the engine adds the peer's origin to its allowed peers (engine.resolveLink), and verifyPin
// belongs where the engine fetches the peer's manifest and network file to run it.

const DEFAULT_ENDPOINT = new URL("/api/inspect", import.meta.url).href;

/**
 * Decides whether to link a peer network.
 *
 * :param url: The peer network's URL.
 * :param options: { endpoint, allowVerdicts } — allowVerdicts defaults to pass and caution;
 *                 review and block are refused.
 * :return: { allow, verdict, score, reasons: [string], pin, report } — when the Inspector
 *          cannot be reached, allow is false and verdict is "unknown" (fail closed).
 */
export async function checkPeer(url, options = {}) {
  const endpoint = options.endpoint || DEFAULT_ENDPOINT;
  const allowVerdicts = options.allowVerdicts || ["pass", "caution"];
  let body;
  try {
    const response = await fetch(`${endpoint}?url=${encodeURIComponent(url)}`);
    body = await response.json().catch(() => ({}));
    if (!response.ok) {
      return { allow: false, verdict: "unknown", score: null, reasons: [body.error || `The Inspector answered ${response.status}.`], pin: null, report: null };
    }
  } catch (error) {
    return { allow: false, verdict: "unknown", score: null, reasons: [`The Inspector could not be reached: ${error.message}`], pin: null, report: null };
  }
  const report = body.report;
  const reasons = report.checks
    .filter((c) => c.status !== "pass")
    .sort((a, b) => (a.status === "fail" ? -1 : 1) - (b.status === "fail" ? -1 : 1))
    .map((c) => c.summary);
  const pin = { approvedAt: report.inspectedAt, combined: report.fingerprint.combined, files: report.fingerprint.files };
  return { allow: allowVerdicts.includes(report.verdict), verdict: report.verdict, score: report.score, reasons, pin, report };
}

/** SHA-256 of a text, hex, the same way the Inspector hashes a file's text. */
export async function sha256Text(text) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * Checks that the files this browser gets are exactly the files the Inspector approved.
 *
 * :param pin: The pin from checkPeer.
 * :param fetchImpl: The fetch function.
 * :return: { ok, reason, changed: [url], missing: [url] } — fails closed when there is no pin.
 */
export async function verifyPin(pin, fetchImpl = globalThis.fetch) {
  if (!pin || !Array.isArray(pin.files) || pin.files.length === 0) {
    return { ok: false, reason: "There is no Inspector seal for this partner, so it is not loaded.", changed: [], missing: [] };
  }
  const changed = [];
  const missing = [];
  for (const file of pin.files) {
    try {
      const response = await fetchImpl(file.url, { cache: "no-store" });
      if (!response.ok) { missing.push(file.url); continue; }
      // The Inspector hashes at most 2,000,000 characters of a file.
      const text = (await response.text()).slice(0, 2_000_000);
      if ((await sha256Text(text)) !== file.sha256) changed.push(file.url);
    } catch {
      missing.push(file.url);
    }
  }
  const ok = changed.length === 0 && missing.length === 0;
  let reason = "Every file matches what the Inspector approved.";
  if (changed.length) reason = `${changed.length} file${changed.length > 1 ? "s" : ""} differ from what the Inspector approved: the partner changed, or it shows the Inspector different files from the ones it gives visitors.`;
  else if (missing.length) reason = `${missing.length} approved file${missing.length > 1 ? "s" : ""} could not be loaded, so the partner is not loaded.`;
  return { ok, reason, changed, missing };
}
