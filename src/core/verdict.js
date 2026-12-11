// Scoring and verdict, shared by the server report and the browser (no Node imports).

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

