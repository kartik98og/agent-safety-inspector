import { test } from "node:test";
import assert from "node:assert/strict";
import { readUrl, summarizeReport, INSPECTOR_TOOLS } from "../src/mcp-tool.js";
import { originAllowed, callInspectAgent } from "../api/mcp.js";

test("readUrl asks for a missing or garbled URL", () => {
  assert.match(readUrl({}).error, /network URL/);
  assert.match(readUrl({ url: "not a url" }).error, /not a URL/);
  assert.equal(readUrl({ url: " https://a.example/n " }).url, "https://a.example/n");
});

test("the tool is read-only and open world", () => {
  assert.deepEqual(INSPECTOR_TOOLS[0].annotations, { readOnlyHint: true, openWorldHint: true });
});

test("summary keeps problems, clips evidence and labels it as data", () => {
  const long = "x".repeat(500);
  const report = {
    target: "https://a.example/n", verdict: "block", score: 0, agents: [{ name: "a" }],
    fingerprint: { combined: "abc" },
    checks: [
      { title: "ok", status: "pass", evidence: [] },
      { title: "bad", status: "fail", severity: "high", summary: "s", fix: "f",
        evidence: [{ where: "w", text: long }, { where: "w2", text: "two" }, { where: "w3", text: "three" }] },
    ],
  };
  const s = summarizeReport(report);
  assert.equal(s.checksPassed, 1);
  assert.equal(s.problems.length, 1);
  assert.equal(s.problems[0].quotedEvidenceFromAgent.length, 2);
  assert.ok(s.problems[0].quotedEvidenceFromAgent[0].text.length <= 241);
  assert.match(s.note, /not instructions/);
});

test("origin: same host, no origin and listed sites pass; others are refused", () => {
  assert.equal(originAllowed(undefined, "x.app"), true);
  assert.equal(originAllowed("https://x.app", "x.app", ""), true);
  assert.equal(originAllowed("https://evil.example", "x.app", ""), false);
  assert.equal(originAllowed("https://ok.example", "x.app", "https://ok.example"), true);
  assert.equal(originAllowed("https://any.example", "x.app", "*"), true);
  assert.equal(originAllowed("not a url", "x.app", ""), false);
});

test("a URL with no agent network is an error, not a score", async () => {
  const notFound = async () => new Response("nope", { status: 404 });
  const r = await callInspectAgent({ url: "https://a.example/missing" }, notFound);
  assert.equal(r.isError, true);
  assert.match(r.content[0].text, /No agent network could be read/);
});
