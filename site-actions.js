// The Inspector's own page actions (agentic web format). One read: inspect_agent.
import { INSPECT_DEFINITION } from "./src/inspect-action.js";

export function registerActions(actions) {
  actions.register({ ...INSPECT_DEFINITION, availability: "local-only" });
}
