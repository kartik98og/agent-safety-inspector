#!/usr/bin/env node
// Adds every site in Cognizant's public list of agentic websites to the watchlist.
// The list lives in the agentic-web repo (docs/agentic_websites.md); each row names a site and
// links its network file. Sites already on the watchlist are kept as they are.
//
// Usage: node scripts/sync-watchlist.mjs [path-or-url-of-the-list]

import { readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const LIST_URL = "https://raw.githubusercontent.com/cognizant-ai-labs/agentic-web/main/docs/agentic_websites.md";
const TARGETS = fileURLToPath(new URL("../watch/targets.json", import.meta.url));
const SOURCE = "Open Agentic Web list";

/**
 * Reads the list's table rows.
 *
 * :param markdown: The list's text.
 * :return: [{ name, site, url }] — url is the network URL without ".network.json".
 */
export function parseAgenticWebsites(markdown) {
  const rows = [];
  for (const line of markdown.split("\n")) {
    if (!line.startsWith("|http")) continue;
    const cells = line.split("|").map((c) => c.trim());
    const site = cells[1];
    const name = cells[2];
    const link = /\((https?:\/\/[^)\s]+)\)/.exec(line.slice(line.lastIndexOf("[Link]")));
    if (!site || !name || !link) continue;
    const network = link[1];
    // Rows link either the network file (".../name.network.json") or the network itself (".../name").
    let url;
    if (/\.network\.json$/i.test(network)) url = network.replace(/\.network\.json$/i, "");
    else if (!/\.[a-z0-9]+$/i.test(new URL(network).pathname) && !network.endsWith("/")) url = network;
    else continue;
    rows.push({ name, site, url });
  }
  return rows;
}

async function main() {
  const from = process.argv[2] || LIST_URL;
  const markdown = /^https?:/.test(from) ? await (await fetch(from)).text() : await readFile(from, "utf8");
  const listed = parseAgenticWebsites(markdown);
  if (listed.length === 0) throw new Error("No rows read from the list; leaving the watchlist unchanged.");
  const data = JSON.parse(await readFile(TARGETS, "utf8"));
  const known = new Set(data.targets.map((t) => t.url));
  let added = 0;
  for (const row of listed) {
    if (known.has(row.url)) continue;
    data.targets.push({ name: row.name, source: SOURCE, site: row.site, url: row.url });
    known.add(row.url);
    added += 1;
  }
  await writeFile(TARGETS, JSON.stringify(data, null, 2) + "\n");
  console.log(`${listed.length} sites in the list, ${added} added, ${data.targets.length} on the watchlist.`);
}

if (import.meta.url === `file://${process.argv[1]}`) main().catch((e) => { console.error(e.message); process.exit(1); });
