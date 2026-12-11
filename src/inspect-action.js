// The inspect_agent action, shared by the Inspector's own page and its action bridge.
// It asks this site's API for a report and returns a short summary an agent can relay.

const API = new URL("/api/inspect", import.meta.url).href;

/**
 * Inspects one agent network and summarises the report for another agent.
 *
 * :param args: { url } — the network URL to check.
 * :return: { verdict, score, target, problems: [{ check, risk, summary, evidence }], reportPage, note }.
 */
export async function inspectAgent({ url }) {
  const response = await fetch(`${API}?url=${encodeURIComponent(String(url || ""))}`);
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error || `The Inspector answered ${response.status}.`);
  const { report } = body;
  return {
    verdict: report.verdict,
    score: report.score,
    target: report.target,
    problems: report.checks.filter((c) => c.status !== "pass").map((c) => ({
      check: c.title,
      risk: c.severity,
      summary: c.summary,
      evidence: c.evidence.slice(0, 3).map((e) => `${e.where}: ${e.text}`),
    })),
    reportPage: new URL("/", import.meta.url).href,
    note: report.disclaimer,
  };
}

export const INSPECT_DEFINITION = {
  name: "inspect_agent",
  description: "Check whether an agent network is safe to connect to. Reads only the network's public files and returns a verdict (pass, caution, review or block), a score and the problems found, with evidence. Changes nothing and never calls the inspected network.",
  effect: "read",
  inputSchema: {
    type: "object",
    properties: { url: { type: "string", description: "The network's full URL, such as https://partner.example/partner_network." } },
    required: ["url"],
    additionalProperties: false,
  },
  execute: inspectAgent,
};
