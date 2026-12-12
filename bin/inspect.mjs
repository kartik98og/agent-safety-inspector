#!/usr/bin/env node
// Usage: node bin/inspect.mjs <agent URL> [--json]
//
// Prints a readable report card, or the JSON report with --json. Exits 3 when nothing could be read, 2 on "block",
// 1 on "review", 0 otherwise, so it can gate a build or a link.

import { inspect } from "../src/index.js";
import { aiReview, anthropicCaller } from "../src/core/ai-review.js";
import { FileHistory } from "../src/node/file-history.js";
import { fileURLToPath } from "node:url";

// Snapshots for rug-pull detection live next to the project unless told otherwise.
const HISTORY_DIR = process.env.INSPECTOR_HISTORY || fileURLToPath(new URL("../data/history", import.meta.url));

const ICON = { pass: "PASS", warn: "WARN", fail: "FAIL" };

async function main(argv) {
  const json = argv.includes("--json");
  const target = argv.find((a) => !a.startsWith("--"));
  if (!target) {
    console.error("Usage: node bin/inspect.mjs <agent URL> [--json]");
    return 64;
  }
  // The AI review runs only when a key is in the environment; the key is never printed.
  const key = process.env.ANTHROPIC_API_KEY;
  const extraChecks = key && !argv.includes("--no-ai")
    ? async (model) => [await aiReview(model, anthropicCaller(key, { model: process.env.INSPECTOR_MODEL }))]
    : null;
  const store = argv.includes("--no-history") ? null : new FileHistory(HISTORY_DIR);
  // Save the snapshot only after something was read, so an outage never becomes a baseline.
  let pending = null;
  const history = store && { list: (k) => store.list(k), add: async (k, snap) => { pending = [k, snap]; } };
  const { model, report } = await inspect(target, { extraChecks, history });
  if (model.files.length === 0) {
    const why = model.readErrors?.[0]?.message || "no files could be read";
    console.error(`Could not read an agent network at ${target}: ${why}. No verdict given.`);
    return 3;
  }
  if (pending) await store.add(...pending);
  if (!extraChecks && !json) console.log("(AI review skipped: set ANTHROPIC_API_KEY to turn it on.)");
  if (json) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    console.log(`Agent Safety Inspector ${report.inspector.version}`);
    console.log(`Target:  ${report.target}`);
    console.log(`Verdict: ${report.verdict.toUpperCase()}  (score ${report.score}/100)`);
    console.log("");
    for (const c of report.checks) {
      console.log(`[${ICON[c.status]}] ${c.title}${c.status === "pass" ? "" : ` (${c.severity})`}`);
      if (c.status !== "pass") {
        console.log(`       ${c.summary}`);
        for (const e of c.evidence.slice(0, 4)) console.log(`       - ${e.where}: ${e.text}`);
        if (c.fix) console.log(`       Fix: ${c.fix}`);
      }
    }
    console.log("");
    console.log(`Fingerprint: ${report.fingerprint.combined.slice(0, 16)}… over ${report.fingerprint.files.length} files`);
    console.log(report.disclaimer);
  }
  return { block: 2, review: 1 }[report.verdict] ?? 0;
}

main(process.argv.slice(2)).then((code) => process.exit(code), (error) => {
  console.error(error.message);
  process.exit(70);
});
