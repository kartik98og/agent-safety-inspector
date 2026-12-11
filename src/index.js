// Agent Safety Inspector: the public entry point.

import * as cognizant from "./adapters/cognizant-agentic-web.js";
import { buildReport, verdictFor } from "./core/report.js";
import { changesCheck, diffSnapshots, snapshotOf } from "./core/history.js";

const ADAPTERS = { [cognizant.FORMAT]: cognizant };

/**
 * Picks the adapter for a target. Only the Cognizant agentic web format exists today;
 * MCP, WebMCP and A2A adapters plug in here.
 */
export function adapterFor(target, format) {
  if (format) {
    const adapter = ADAPTERS[format];
    if (!adapter) throw new Error(`Unknown format "${format}". Known: ${Object.keys(ADAPTERS).join(", ")}.`);
    return adapter;
  }
  return cognizant;
}

/**
 * Inspects one agent and returns its trust report.
 *
 * :param target: The agent's URL (for the agentic web: the network URL).
 * :param options: { format, fetch, extraChecks, history } — history is a store with
 *                 list(target) and add(target, snapshot); with it, the report compares
 *                 this version with the last one and saves this one.
 */
export async function inspect(target, options = {}) {
  const adapter = adapterFor(target, options.format);
  const model = await adapter.load(target, options.fetch || globalThis.fetch);
  const extra = options.extraChecks ? await options.extraChecks(model) : [];
  const report = buildReport(model, extra);
  if (options.history) {
    const snapshot = snapshotOf(model, report);
    const previous = (await options.history.list(model.target)).at(-1) || null;
    const diff = previous ? diffSnapshots(previous, snapshot) : null;
    report.checks.push(changesCheck(diff));
    report.changes = diff;
    Object.assign(report, verdictFor(report.checks));
    snapshot.verdict = report.verdict;
    snapshot.score = report.score;
    await options.history.add(model.target, snapshot);
  }
  return { model, report };
}

export { buildReport };
