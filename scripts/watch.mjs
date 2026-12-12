#!/usr/bin/env node
// Public watch (every 6 hours): inspects every agent in watch/targets.json, compares it with its last
// snapshot, and writes watch/feed.json (current state) and watch/events.json (every change).
// Runs on a schedule in GitHub Actions; no site has to sign up to be watched.
//
// What is published: for each site, whether it could be read and when it last changed, and for
// the whole ecosystem, how many sites fail or warn on each check. Per-site verdicts are not
// published here; anyone can inspect a site themselves on the Inspector page.
//
// Usage: node scripts/watch.mjs

import { readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { inspect } from "../src/index.js";
import { FileHistory } from "../src/node/file-history.js";

// WATCH_DIR points the scan at another folder (used by tests); the default is ../watch.
const dir = (p) => process.env.WATCH_DIR ? `${process.env.WATCH_DIR}/${p}` : fileURLToPath(new URL(`../watch/${p}`, import.meta.url));
const KEEP_EVENTS = 500;
const PARALLEL = 8;
const USER_AGENT = "AgentSafetyInspector-Watch/1.0 (+https://github.com/kartik98og/agent-safety-inspector)";

// Every request says who is reading, so site owners can see it in their logs.
const politeFetch = (url, init = {}) => fetch(url, { ...init, headers: { ...(init.headers || {}), "User-Agent": USER_AGENT } });

async function readJson(path, fallback) {
  try { return JSON.parse(await readFile(path, "utf8")); } catch { return fallback; }
}

/** What changed, in neutral words: counts of changed parts, no verdict. */
function describe(diff) {
  const parts = [];
  const lines = diff.instructions.reduce((n, i) => n + i.added.length + i.removed.length, 0);
  if (lines) parts.push(`${lines} instruction line${lines > 1 ? "s" : ""} changed`);
  if (diff.actions.added.length) parts.push(`${diff.actions.added.length} action${diff.actions.added.length > 1 ? "s" : ""} added`);
  if (diff.actions.removed.length) parts.push(`${diff.actions.removed.length} action${diff.actions.removed.length > 1 ? "s" : ""} removed`);
  if (diff.reach.added.length) parts.push(`${diff.reach.added.length} new contact${diff.reach.added.length > 1 ? "s" : ""}`);
  const files = diff.files.changed.length + diff.files.added.length + diff.files.removed.length;
  if (files) parts.push(`${files} file${files > 1 ? "s" : ""} changed`);
  return parts.join(", ") || "files changed";
}

/** True when only file contents changed: same instructions, actions, contacts and data rules.
 *  The verdict is not compared: a recorded change itself turns a verdict to caution, so it flips
 *  between scans without anything real changing. New failures still count as a real change. */
function filesOnly(diff) {
  return diff.instructions.length === 0 && !diff.agents.added.length && !diff.agents.removed.length && !diff.actions.added.length && !diff.actions.removed.length && !(diff.actions.changed || []).length
    && !diff.reach.added.length && !diff.reach.removed.length && !diff.newFailures.length;
}

/** Runs fn over items, at most `limit` at a time, keeping the input order in the results. */
async function pool(items, limit, fn) {
  const out = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) { const i = next++; out[i] = await fn(items[i], i); }
  }));
  return out;
}

async function main() {
  const { targets } = await readJson(dir("targets.json"), { targets: [] });
  const store = new FileHistory(dir("history"));
  const events = await readJson(dir("events.json"), []);
  const previousFeed = await readJson(dir("feed.json"), { agents: [] });
  const now = new Date().toISOString();
  const newEvents = [];
  const checkTally = new Map();

  const agents = await pool(targets, PARALLEL, async (t) => {
    const before = previousFeed.agents.find((a) => a.url === t.url);
    const base = { name: t.name, source: t.source, site: t.site || null, url: t.url, firstSeen: before?.firstSeen || now };
    try {
      // Hold the snapshot until we know something was read: an outage must not become a
      // baseline, or the next good read would look like a change.
      let pending = null;
      const history = { list: (k) => store.list(k), add: async (k, snap) => { pending = [k, snap]; } };
      const { model, report } = await inspect(t.url, { history, fetch: politeFetch });
      if (model.files.length === 0) throw new Error(model.readErrors?.[0]?.message || "none of the agent's files could be read");
      await store.add(...pending);
      for (const c of report.checks) {
        if (c.id === "changes") continue;
        const row = checkTally.get(c.id) || { id: c.id, title: c.title, fail: 0, warn: 0, pass: 0 };
        row[c.status] = (row[c.status] || 0) + 1;
        checkTally.set(c.id, row);
      }
      const diff = report.changes;
      let changed = Boolean(diff?.changed);
      let volatile = [];
      // Some sites serve a file that differs on every request (a timestamp or a nonce). If only
      // files changed, read again at once; files that differ between two back-to-back reads are
      // volatile, and a change in them alone is not recorded.
      if (changed && filesOnly(diff)) {
        const again = await inspect(t.url, { fetch: politeFetch });
        const second = new Map(again.report.fingerprint.files.map((f) => [f.url, f.sha256]));
        const changedUrls = [...diff.files.changed, ...diff.files.added];
        volatile = report.fingerprint.files.filter((f) => second.get(f.url) !== f.sha256).map((f) => f.url);
        if (changedUrls.length > 0 && changedUrls.every((u) => volatile.includes(u))) changed = false;
      }
      if (changed) newEvents.push({ at: now, name: t.name, site: t.site || null, url: t.url, since: diff.since, summary: describe(diff) });
      console.log(`read   ${t.name}${changed ? "  (CHANGED)" : ""}${volatile.length ? `  (${volatile.length} volatile)` : ""}`);
      return { ...base, status: "read", files: report.fingerprint.files.length, volatileFiles: volatile.length || undefined, lastChecked: now, lastChanged: changed ? now : before?.lastChanged || null };
    } catch (error) {
      console.log(`unread ${t.name}: ${String(error.message || error).slice(0, 120)}`);
      return { ...base, status: "unreachable", files: before?.files ?? null, lastChecked: before?.lastChecked || null, lastTried: now, lastChanged: before?.lastChanged || null, error: String(error.message || error).slice(0, 200) };
    }
  });

  events.unshift(...newEvents);
  const read = agents.filter((a) => a.status === "read").length;
  const ecosystem = {
    sites: agents.length,
    read,
    unreachable: agents.length - read,
    changedThisScan: newEvents.length,
    checks: [...checkTally.values()].sort((a, b) => (b.fail + b.warn) - (a.fail + a.warn)),
  };
  await writeFile(dir("events.json"), JSON.stringify(events.slice(0, KEEP_EVENTS), null, 2) + "\n");
  await writeFile(dir("feed.json"), JSON.stringify({ updatedAt: now, ecosystem, agents, recentEvents: events.slice(0, 30) }, null, 2) + "\n");
  console.log(`\n${agents.length} sites: ${read} read, ${agents.length - read} not reachable, ${newEvents.length} changed.`);
}

main().catch((e) => { console.error(e); process.exit(1); });
