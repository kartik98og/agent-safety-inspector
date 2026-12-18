// Mounts the agentic web runtime's chat on the Inspector's home page, so a visitor (and
// the challenge's Stage 1 check) can run the published network, agent_safety_inspector,
// right here. The chat's one tool is inspect_agent, a read-only site action, so it needs
// no confirmation dialog.

export class AssistantMount {
  /** The first chat message once the visitor has a key. */
  static GREETING = "Give me the address of an agentic website's network and I will check whether it is safe to connect to, and explain why.";

  /**
   * Boot the runtime and report the result in the status line.
   *
   * :return: The runtime engine, or null when boot failed.
   */
  static async start() {
    const status = document.querySelector("#assistant-status");
    const siteBase = new URL("/", document.URL).href;
    try {
      const { boot } = await import("/runtime/index.js");
      const booted = await boot("#agent-app", {
        originUrl: siteBase,
        sandboxWorkerUrl: new URL("runtime/sandbox-worker.js", siteBase).href,
      });
      const needsKey = AssistantMount.needsKey(booted.engine);
      status.textContent = needsKey
        ? "The chat needs your AI provider key. Add it in AI model settings below."
        : "Chat connected.";
      if (!needsKey) {
        AssistantMount.greet();
      }
      return booted.engine;
    } catch (error) {
      // The page must keep working without the chat.
      status.textContent = "The chat could not load. You can still use the form above.";
      console.error("Assistant startup failed", error);
      return null;
    }
  }

  /**
   * Tell whether the chat needs the visitor's key before it can answer, the same test as
   * the runtime's "API key required" badge.
   *
   * :param engine: The runtime's engine.
   * :return: True when the site uses a real model, does not pay for it, and has no key.
   */
  static needsKey(engine) {
    return !engine.mockLLM
      && !engine.publisherFundedLLM
      && (!engine.byokKey || engine.byokKey === "demo");
  }

  /** Replace the runtime's general first chat message with GREETING. */
  static greet() {
    const first = document.querySelector("#ns-msgs .ns-msg.bot");
    if (first) {
      first.textContent = AssistantMount.GREETING;
    }
  }
}

AssistantMount.start();
