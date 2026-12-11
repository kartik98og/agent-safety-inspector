// Gullwing Deals bridge: what other sites' assistants may call. Reads only.
export const CALLERS = ["https://caller.example"];
export const BRIDGE = [
  { name: "get_deals", description: "Reads today's deals with prices and dates.", effect: "read", callerOrigins: CALLERS },
];
