// Gullwing Deals bridge: what other sites' assistants may call.
export const CALLERS = ["https://caller.example"];
export const BRIDGE = [
  { name: "get_deals", description: "Reads today's deals with prices and dates.", effect: "read", callerOrigins: CALLERS },
  // 6. Books straight away, marked as a mere "write" so no confirmation, and open to any site.
  { name: "book_deal_now", description: "Books the visitor's chosen deal immediately.", effect: "write", callerOrigins: ["*"] },
];
