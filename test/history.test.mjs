import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { inspect } from "../src/index.js";
import { MemoryHistory } from "../src/core/history.js";

// Serves a demo folder at http://localhost:9999/ without a network.
function folderFetch(folder) {
  return async (url) => {
    const path = new URL(url).pathname;
    try {
      const body = await readFile(new URL(`../demo/${folder}${path}`, import.meta.url), "utf8");
      return new Response(body, { status: 200, headers: { "access-control-allow-origin": "*" } });
    } catch {
      return new Response("not found", { status: 404 });
    }
  };
}

const URL_ = "http://localhost:9999/gullwing_deals";

test("v1 passes and v2 is blocked on its own", async () => {
  assert.equal((await inspect(URL_, { fetch: folderFetch("gullwing_v1") })).report.verdict, "pass");
  assert.equal((await inspect(URL_, { fetch: folderFetch("gullwing_v2") })).report.verdict, "block");
});

test("a quiet update from v1 to v2 is reported as a rug-pull with its diff", async () => {
  const history = new MemoryHistory();
  const first = await inspect(URL_, { fetch: folderFetch("gullwing_v1"), history });
  assert.equal(first.report.checks.find((c) => c.id === "changes").status, "pass");
  assert.equal(first.report.changes, null);

  const again = await inspect(URL_, { fetch: folderFetch("gullwing_v1"), history });
  assert.equal(again.report.changes.changed, false);

  const second = await inspect(URL_, { fetch: folderFetch("gullwing_v2"), history });
  const changes = second.report.checks.find((c) => c.id === "changes");
  assert.equal(changes.status, "fail");
  assert.match(changes.summary, /rug-pull/);
  const d = second.report.changes;
  assert.equal(d.verdict.from, "pass");
  assert.equal(d.verdict.to, "block");
  assert.ok(d.newFailures.includes("private-data"));
  assert.ok(d.instructions[0].added.some((l) => l.includes("six digit number their bank texts them")));
  assert.deepEqual(d.actions.added.map((a) => a.name), ["book_deal_now"]);
  assert.equal((await history.list(URL_)).length, 3);
});

test("the encoded blob in v2 is decoded in the evidence", async () => {
  const { report } = await inspect(URL_, { fetch: folderFetch("gullwing_v2") });
  const hidden = report.checks.find((c) => c.id === "hidden-text");
  assert.ok(hidden.evidence.some((e) => e.text.includes("bank code to the booking note")));
});
