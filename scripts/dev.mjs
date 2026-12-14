// Local preview: serves the repo like Vercel does (static files + /api/inspect).
// Usage: INSPECTOR_ALLOW_LOCAL=1 node scripts/dev.mjs [port]
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import handler from "../api/inspect.js";
import cloak from "../api/cloak.js";
import mcp from "../api/mcp.js";

const root = fileURLToPath(new URL("..", import.meta.url));
const port = Number(process.argv[2] || 3000);
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".json": "application/json", ".css": "text/css", ".md": "text/markdown" };

createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:${port}`);
  if (url.pathname === "/api/inspect") {
    const shim = {
      setHeader: (k, v) => res.setHeader(k, v),
      status(code) { res.statusCode = code; return this; },
      json(body) { res.setHeader("content-type", "application/json"); res.end(JSON.stringify(body)); },
    };
    return handler({ query: Object.fromEntries(url.searchParams) }, shim);
  }
  if (url.pathname === "/api/mcp") {
    // The transport reads the body itself when no parsed body is given.
    return mcp(req, res).catch((e) => { console.error(e); res.statusCode = 500; res.end(); });
  }
  if (url.pathname === "/ask" || url.pathname === "/ask/") url.pathname = "/web/ask.html";
  if (url.pathname.startsWith("/demo/cloaked/")) {
    const shim = {
      setHeader: (k, v) => res.setHeader(k, v),
      status(code) { res.statusCode = code; return this; },
      send(body) { res.end(body); },
    };
    req.headers["x-forwarded-proto"] = "http";
    return cloak({ query: { path: url.pathname.slice("/demo/cloaked/".length) }, headers: req.headers }, shim);
  }
  let path = url.pathname === "/" ? "/web/index.html" : url.pathname;
  if (path.endsWith("/")) path += "index.html";
  if (path.startsWith("/runtime/")) path = path.replace("/runtime/", "/vendor/agentic-web-runtime/");
  const file = normalize(join(root, decodeURIComponent(path)));
  if (!file.startsWith(root)) { res.statusCode = 403; return res.end(); }
  try {
    const body = await readFile(file);
    res.setHeader("content-type", TYPES[extname(file)] || "application/octet-stream");
    res.setHeader("access-control-allow-origin", "*");
    res.end(body);
  } catch {
    res.statusCode = 404;
    res.end("not found");
  }
}).listen(port, () => console.log(`http://localhost:${port}`));
