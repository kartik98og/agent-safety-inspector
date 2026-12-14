// Vercel function: POST /api/mcp — the Inspector as an MCP server.
//
// One tool, inspect_agent, runs the same code checks as /api/inspect. Any MCP client can call it,
// and the "Ask the Inspector" page calls it through AI Connect, so the visitor's own AI account
// reads the results. The server is stateless over Streamable HTTP: one server and transport per
// request, answered as JSON. It holds no key and stores nothing.
//
// Origins: the MCP specification asks a server to check Origin. This one answers requests with no
// Origin (server-side clients) and pages on its own host, plus any site named in ALLOWED_ORIGIN
// (comma separated, or *), and refuses the rest with 403.

import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { inspect } from "../src/index.js";
import { INSPECT_AGENT, INSPECTOR_TOOLS, readUrl, summarizeReport } from "../src/mcp-tool.js";
import { guardedFetch } from "./inspect.js";

/** Whether a browser on this origin may call the server. */
export function originAllowed(origin, host, allowed = process.env.ALLOWED_ORIGIN || "") {
  if (!origin) return true;
  let originHost;
  try { originHost = new URL(origin).host; } catch { return false; }
  if (host && originHost === host) return true;
  const list = allowed.split(",").map((s) => s.trim()).filter(Boolean);
  return list.includes("*") || list.includes(origin);
}

/** Runs the tool; returns an MCP tool result. Exported for tests. */
export async function callInspectAgent(args, fetchImpl) {
  const read = readUrl(args);
  if (read.error) return { isError: true, content: [{ type: "text", text: read.error }] };
  try {
    const { model, report } = await inspect(read.url, { fetch: fetchImpl });
    // No agent means nothing was read to judge: say why instead of scoring an empty network.
    if (model.agents.length === 0) {
      const reason = model.readErrors[0]?.message || "no agent files were found";
      return { isError: true, content: [{ type: "text", text: `No agent network could be read at ${read.url}: ${reason}.` }] };
    }
    return { content: [{ type: "text", text: JSON.stringify(summarizeReport(report)) }] };
  } catch (error) {
    return { isError: true, content: [{ type: "text", text: `The inspection failed: ${error.message}` }] };
  }
}

function inspectorServer(fetchImpl) {
  const server = new Server({ name: "agent-safety-inspector", version: "0.1.0" }, { capabilities: { tools: {} } });
  server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: INSPECTOR_TOOLS }));
  server.setRequestHandler(CallToolRequestSchema, async ({ params }) => {
    if (params.name !== INSPECT_AGENT) {
      return { isError: true, content: [{ type: "text", text: `Unknown tool ${params.name}` }] };
    }
    return callInspectAgent(params.arguments ?? {}, fetchImpl);
  });
  return server;
}

export default async function handler(req, res) {
  res.setHeader("cache-control", "no-store");
  if (!originAllowed(req.headers.origin, req.headers.host)) {
    res.statusCode = 403;
    res.end("Forbidden origin");
    return;
  }
  // Local development only, as in /api/inspect.
  const fetchImpl = process.env.INSPECTOR_ALLOW_LOCAL === "1" ? globalThis.fetch : guardedFetch();
  const server = inspectorServer(fetchImpl);
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  res.on("close", () => {
    void transport.close();
    void server.close();
  });
  await server.connect(transport);
  // Vercel has already parsed a JSON body; pass it so the transport does not read the stream again.
  await transport.handleRequest(req, res, req.body);
}
