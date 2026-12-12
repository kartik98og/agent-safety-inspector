import { test } from "node:test";
import assert from "node:assert/strict";
import { parseAgenticWebsites } from "../scripts/sync-watchlist.mjs";

const SAMPLE = `| URL | Name | Description | DevPost Team | Agent URL |
|---|---|---|---|---|
|https://a.example/|Site A| Does a thing (with brackets).| - | [Link](https://a.example/app/site_a.network.json) |
|https://b.example/|Site B| Links the network itself.| Bee | [Link](https://b.example/site_b) |
|https://c.example/|Site C| Links a page, not a network.| - | [Link](https://c.example/index.html) |
|https://d.example/|Site D| No agent link.| - | - |`;

test("reads network URLs from the list and skips rows without one", () => {
  assert.deepEqual(parseAgenticWebsites(SAMPLE), [
    { name: "Site A", site: "https://a.example/", url: "https://a.example/app/site_a" },
    { name: "Site B", site: "https://b.example/", url: "https://b.example/site_b" },
  ]);
});
