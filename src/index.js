// Agent Safety Inspector: the public entry point.

import * as cognizant from "./adapters/cognizant-agentic-web.js";
import { buildReport } from "./core/report.js";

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
 * :param options: { format, fetch, extraChecks }.
 */
export async function inspect(target, options = {}) {
  const adapter = adapterFor(target, options.format);
  const model = await adapter.load(target, options.fetch || globalThis.fetch);
  const extra = options.extraChecks ? await options.extraChecks(model) : [];
  return { model, report: buildReport(model, extra) };
}

export { buildReport };
