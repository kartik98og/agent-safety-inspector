#!/usr/bin/env node
// Public watch (every 6 hours): inspects every agent in watch/targets.json, compares it with its last
// snapshot, and writes watch/feed.json (current state) and watch/events.json (every change).
// Runs on a schedule in GitHub Actions; no user has to sign up for an agent to be watched.
//
// Usage: node scripts/watch.mjs

import { readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { inspect } from "../src/index.js";
import { FileHistory } from "../src/node/file-history.js";

const dir = (p) => fileURLToPath(new URL(`../watch/${p}`, import.meta.url));
const KEEP_EVENTS = 200;

async function readJson(path, fallback) {
  try { return JSON.parse(await readFile(path, "utf8")); } catch { return fallback; }
}

/** One short line per change, for the feed. */
function describe(diff) {
  const parts = [];
  if (diff.verdict.from !== diff.verdict.to) parts.push(`verdict ${diff.verdict.from} → ${diff.verdict.to}`);
  if (diff.newFailures.length) parts.push(`now fails: ${diff.newFailures.join(", ")}`);
  const lines = diff.instructions.reduce((n, i) => n + i.added.length + i.removed.length, 0);
  if (lines) parts.push(`${lines} instruction line${lines > 1 ? "s" : ""} changed`);
  if (diff.actions.added.length) parts.push(`actions added: ${diff.actions.added.map((a) => a.name).join(", ")}`);
  if (diff.reach.added.length) parts.push(`${diff.reach.added.length} new contact${diff.reach.added.length > 1 ? "s" : ""}`);
  const files = diff.files.changed.length + diff.files.added.length + diff.files.removed.length;
  if (files) parts.push(`${files} file${files > 1 ? "s" : ""} changed`);
  return parts.join("; ") || "files changed";
}

async function main() {
  const { targets } = await readJson(dir("targets.json"), { targets: [] });
  const store = new FileHistory(dir("history"));
  const events = await readJson(dir("events.json"), []);
  const previousFeed = await readJson(dir("feed.json"), { agents: [] });
  const now = new Date().toISOString();
  const agents = [];

  for (const t of targets) {
    const before = previousFeed.agents.find((a) => a.url === t.url);
    try {
      // Hold the snapshot until we know something was read: an outage must not become a
      // baseline, or the next good read would look like a change.
      let pending = null;
      const history = { list: (k) => store.list(k), add: async (k, snap) => { pending = [k, snap]; } };
      const { model, report } = await inspect(t.url, { history });
      if (model.files.length === 0) throw new Error(model.readErrors?.[0]?.message || "none of the agent's files could be read");
      await store.add(...pending);
      const diff = report.changes;
      if (diff?.changed) {
        events.unshift({
          at: now, name: t.name, url: t.url, since: diff.since,
          verdict: report.verdict, score: report.score,
          rugPull: diff.newFailures.length > 0,
          summary: describe(diff),
          evidence: (report.checks.find((c) => c.id === "changes")?.evidence || []).slice(0, 8),
        });
      }
      agents.push({
        name: t.name, source: t.source, url: t.url, status: "checked",
        verdict: report.verdict, score: report.score, files: report.fingerprint.files.length,
        firstSeen: before?.firstSeen || now, lastChecked: now,
        lastChanged: diff?.changed ? now : before?.lastChanged || null,
        failing: report.checks.filter((c) => c.status === "fail").map((c) => c.title),
      });
      console.log(`${report.verdict.toUpperCase().padEnd(7)} ${t.name}${diff?.changed ? "  (CHANGED)" : ""}`);
    } catch (error) {
      agents.push({ ...(before || {}), name: t.name, source: t.source, url: t.url, status: "unreachable", lastTried: now, error: String(error.message || error).slice(0, 200) });
      console.log(`UNREACHABLE ${t.name}: ${error.message}`);
    }
  }

  await writeFile(dir("events.json"), JSON.stringify(events.slice(0, KEEP_EVENTS), null, 2) + "\n");
  await writeFile(dir("feed.json"), JSON.stringify({ updatedAt: now, agents, recentEvents: events.slice(0, 20) }, null, 2) + "\n");
}

main().catch((e) => { console.error(e); process.exit(1); });
