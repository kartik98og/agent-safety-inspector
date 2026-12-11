import { test } from "node:test";
import assert from "node:assert/strict";
import { guardedFetch, isPrivateAddress } from "../api/inspect.js";

test("private, loopback and metadata addresses are refused", () => {
  for (const a of ["127.0.0.1", "10.1.2.3", "172.16.0.1", "192.168.1.1", "169.254.169.254", "100.64.0.1", "::1", "fd00::1", "fe80::1", "::ffff:127.0.0.1"]) {
    assert.equal(isPrivateAddress(a), true, a);
  }
  for (const a of ["8.8.8.8", "76.76.21.21", "2606:4700::1111"]) assert.equal(isPrivateAddress(a), false, a);
});

test("the guarded fetch refuses http, private hosts and names that resolve privately", async () => {
  const ok = async () => new Response("ok");
  const publicDns = async () => [{ address: "76.76.21.21" }];
  const sneakyDns = async () => [{ address: "169.254.169.254" }];
  await assert.rejects(guardedFetch(ok, publicDns)("http://partner.example/x"), /only https/);
  await assert.rejects(guardedFetch(ok, publicDns)("https://127.0.0.1/x"), /private or local/);
  await assert.rejects(guardedFetch(ok, sneakyDns)("https://metadata.example/x"), /private or local/);
  assert.equal(await (await guardedFetch(ok, publicDns)("https://partner.example/x")).text(), "ok");
});
