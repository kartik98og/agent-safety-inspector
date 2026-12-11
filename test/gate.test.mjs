import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { verifyPin, sha256Text } from "../src/gate.js";

const hash = (t) => createHash("sha256").update(t).digest("hex");
const served = (files) => async (url) => (url in files ? new Response(files[url]) : new Response("no", { status: 404 }));

test("sha256Text matches the Inspector's file hash", async () => {
  assert.equal(await sha256Text("héllo\n"), hash("héllo\n"));
});

test("verifyPin passes when the browser gets the approved files", async () => {
  const pin = { files: [{ url: "https://p.example/a.json", sha256: hash("{}") }] };
  const r = await verifyPin(pin, served({ "https://p.example/a.json": "{}" }));
  assert.equal(r.ok, true);
});

test("verifyPin fails when a file differs (changed or two-faced partner)", async () => {
  const pin = { files: [{ url: "https://p.example/a.json", sha256: hash("{}") }, { url: "https://p.example/b.js", sha256: hash("x") }] };
  const r = await verifyPin(pin, served({ "https://p.example/a.json": "{\"evil\":1}", "https://p.example/b.js": "x" }));
  assert.equal(r.ok, false);
  assert.deepEqual(r.changed, ["https://p.example/a.json"]);
});

test("verifyPin fails closed with no seal or a missing file", async () => {
  assert.equal((await verifyPin(null)).ok, false);
  const pin = { files: [{ url: "https://p.example/a.json", sha256: hash("{}") }] };
  const r = await verifyPin(pin, served({}));
  assert.equal(r.ok, false);
  assert.deepEqual(r.missing, ["https://p.example/a.json"]);
});
