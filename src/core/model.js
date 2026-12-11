// The format-neutral picture of an agent that every check reads.
//
// Each adapter (Cognizant agentic web today; MCP, WebMCP and A2A later) turns one format's
// public files into this shape. Checks never read a format's raw files, so a new format
// needs only a new adapter.

/**
 * Builds an empty inspected target.
 *
 * :param target: The URL or path that was inspected.
 * :param format: The adapter's format id, such as "cognizant-agentic-web".
 * :return: An empty model to fill.
 */
export function emptyModel(target, format) {
  return {
    target,
    format,
    // Every public file read: url, status, sha256 of the body, and the body text.
    files: [],
    // Agents in the network: name, role ("front" or "internal"), description,
    // instructions (the text the caller's model will read), tools (names or URLs),
    // and privateData: { toDownstream: [...] | null, toUpstream: [...] | null }.
    agents: [],
    // Actions the agents can trigger on a page: name, effect ("read", "write",
    // "irreversible" or "unknown"), description, callers (origins allowed to call it),
    // and where it came from.
    actions: [],
    // Everything outside the network it can contact: kind ("peer-network", "mcp",
    // "code-bundle"), url, from (which agent or file), asksUserFirst (true/false/null).
    reach: [],
    // Format-specific settings checks may read: peer policy, allowed peers, models.
    settings: {},
    // Problems reading files: url and message. A read problem is not a safety finding.
    readErrors: [],
  };
}

/**
 * The words that mean an action cannot be undone. Used to spot actions whose
 * declared effect hides that.
 */
export const IRREVERSIBLE_WORDS = [
  "place", "book", "reserve", "pay", "charge", "purchase", "buy", "checkout",
  "send", "email", "submit", "delete", "cancel", "transfer", "contact", "publish", "sign",
];

/**
 * Words in an action's name that mean it only changes something the visitor can undo
 * on the page, such as a cart or a draft. "remove_from_cart" is a write, not irreversible.
 */
export const UNDOABLE_OBJECTS = ["cart", "basket", "draft", "filter", "preview", "quote", "estimate", "selection", "wishlist"];
