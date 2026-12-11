// What other sites' assistants may call through the Inspector's action bridge.
// inspect_agent only reads public files, so any site may call it.
import { INSPECT_DEFINITION } from "../src/inspect-action.js";

export function registerActions(actions) {
  actions.register({ ...INSPECT_DEFINITION, availability: "bridge", callerOrigins: ["*"] });
}
