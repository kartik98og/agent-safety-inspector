// Turns a model and its check results into the trust report.
//
// The report is the product: a person reads its verdict and evidence; a runtime reads
// its JSON and decides whether to load the agent. Schema "agent-trust-report/v0".

import { createHash } from "node:crypto";
import { ALL_CHECKS } from "./checks.js";

export const SCHEMA = "agent-trust-report/v0";
export const INSPECTOR = { name: "agent-safety-inspector", version: "0.1.0" };

const PENALTY = {
  fail: { high: 40, medium: 20, low: 10 },
  warn: { high: 15, medium: 8, low: 3 },
  pass: { high: 0, medium: 0, low: 0 },
};

/**
 * Scores the checks and picks a verdict.
 *
 * "block" when any high-severity check fails; "review" when any check fails;
 * "caution" when any check warns; otherwise "pass". The score is 100 minus a penalty
 * per finding, never below 0. The verdict, not the score, is what a runtime acts on.
 */
export function verdictFor(checks) {
  const score = Math.max(0, 100 - checks.reduce((sum, c) => sum + PENALTY[c.status][c.severity], 0));
  let verdict = "pass";
  if (checks.some((c) => c.status === "warn")) verdict = "caution";
  if (checks.some((c) => c.status === "fail")) verdict = "review";
  if (checks.some((c) => c.status === "fail" && c.severity === "high")) verdict = "block";
  return { verdict, score };
}

/**
 * A fingerprint of every public file, so a later inspection can tell exactly what changed.
 */
export function fingerprint(model) {
  const files = model.files
    .map((f) => ({ url: f.url, sha256: f.sha256 }))
    .sort((a, b) => a.url.localeCompare(b.url));
  const combined = createHash("sha256").update(files.map((f) => `${f.url} ${f.sha256}`).join("\n")).digest("hex");
  return { combined, files };
}

/**
 * Runs every check on a model and builds the report.
 *
 * :param model: A model from an adapter.
 * :param extraChecks: More check results to include, such as the AI review.
 * :param now: The inspection time.
 */
export function buildReport(model, extraChecks = [], now = new Date()) {
  const checks = [...ALL_CHECKS.map((check) => check(model)), ...extraChecks];
  const { verdict, score } = verdictFor(checks);
  return {
    schema: SCHEMA,
    inspector: INSPECTOR,
    target: model.target,
    format: model.format,
    inspectedAt: now.toISOString(),
    verdict,
    score,
    agents: model.agents.map((a) => ({ name: a.name, role: a.role, description: a.description, tools: a.tools })),
    actions: model.actions.map(({ name, effect, scope, callers }) => ({ name, effect, scope, callers })),
    reach: model.reach.map(({ kind, url, from, asksUserFirst }) => ({ kind, url, from, asksUserFirst })),
    checks,
    fingerprint: fingerprint(model),
    readErrors: model.readErrors,
    disclaimer: "This report is an automated opinion based on the agent's public files at the time shown. It is not a guarantee of safety.",
  };
}
