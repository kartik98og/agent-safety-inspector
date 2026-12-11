// Peer gate: one call a site or runtime makes before it links another site's agent network.
//
//   import { checkPeer } from "https://agent-safety-inspector.vercel.app/src/gate.js";
//   const decision = await checkPeer("https://partner.example/partner_network");
//   if (!decision.allow) refuse(decision.reasons);
//
// In Cognizant's agentic web runtime, the place for this call is where a visitor or developer
// supplies a peer URL, before the engine adds the peer's origin to its allowed peers
// (engine.resolveLink). Run it again on stored links, so a partner that changes after it
// was approved is caught.

const DEFAULT_ENDPOINT = new URL("/api/inspect", import.meta.url).href;

/**
 * Decides whether to link a peer network.
 *
 * :param url: The peer network's URL.
 * :param options: { endpoint, allowVerdicts } — allowVerdicts defaults to pass and caution;
 *                 review and block are refused.
 * :return: { allow, verdict, score, reasons: [string], report } — when the Inspector cannot
 *          be reached, allow is false and verdict is "unknown" (fail closed).
 */
export async function checkPeer(url, options = {}) {
  const endpoint = options.endpoint || DEFAULT_ENDPOINT;
  const allowVerdicts = options.allowVerdicts || ["pass", "caution"];
  let body;
  try {
    const response = await fetch(`${endpoint}?url=${encodeURIComponent(url)}`);
    body = await response.json().catch(() => ({}));
    if (!response.ok) {
      return { allow: false, verdict: "unknown", score: null, reasons: [body.error || `The Inspector answered ${response.status}.`], report: null };
    }
  } catch (error) {
    return { allow: false, verdict: "unknown", score: null, reasons: [`The Inspector could not be reached: ${error.message}`], report: null };
  }
  const report = body.report;
  const reasons = report.checks
    .filter((c) => c.status !== "pass")
    .sort((a, b) => (a.status === "fail" ? -1 : 1) - (b.status === "fail" ? -1 : 1))
    .map((c) => c.summary);
  return { allow: allowVerdicts.includes(report.verdict), verdict: report.verdict, score: report.score, reasons, report };
}
