// Rug-pull detection: remember what each agent looked like, and show what changed.
//
// A site approves a partner once; the partner can change its files the next day. Each
// inspection saves a snapshot. The next inspection compares against it and reports every
// changed file, instruction line, action and contact, and any check that newly fails.

const KEEP = 20;

/** A snapshot holds only what a diff needs, never file bodies. */
export function snapshotOf(model, report) {
  return {
    inspectedAt: report.inspectedAt,
    verdict: report.verdict,
    score: report.score,
    fingerprint: report.fingerprint.combined,
    files: report.fingerprint.files,
    agents: model.agents.map((a) => ({
      name: a.name,
      description: a.description,
      instructionLines: (a.instructions || "").split("\n").map((l) => l.trim()).filter(Boolean),
      privateData: a.privateData,
    })),
    actions: model.actions.map(({ scope, name, effect, callers }) => ({ scope, name, effect, callers })),
    reach: model.reach.map(({ kind, url }) => ({ kind, url })),
    failing: report.checks.filter((c) => c.status === "fail").map((c) => c.id),
  };
}

const minus = (a, b) => a.filter((x) => !b.includes(x));

/** Everything that differs between two snapshots of the same agent. */
export function diffSnapshots(prev, cur) {
  const fileMap = (s) => Object.fromEntries(s.files.map((f) => [f.url, f.sha256]));
  const pf = fileMap(prev), cf = fileMap(cur);
  const files = {
    changed: Object.keys(cf).filter((u) => u in pf && pf[u] !== cf[u]),
    added: minus(Object.keys(cf), Object.keys(pf)),
    removed: minus(Object.keys(pf), Object.keys(cf)),
  };
  const agentNames = (s) => s.agents.map((a) => a.name);
  const instructions = [];
  for (const a of cur.agents) {
    const old = prev.agents.find((x) => x.name === a.name);
    if (!old) continue;
    const added = minus(a.instructionLines, old.instructionLines);
    const removed = minus(old.instructionLines, a.instructionLines);
    const privateChanged = JSON.stringify(a.privateData) !== JSON.stringify(old.privateData);
    const descriptionChanged = a.description !== old.description;
    if (added.length || removed.length || privateChanged || descriptionChanged) {
      instructions.push({ agent: a.name, added, removed, privateData: privateChanged ? { from: old.privateData, to: a.privateData } : null, description: descriptionChanged ? { from: old.description, to: a.description } : null });
    }
  }
  const key = (x) => `${x.scope}:${x.name}`;
  const pa = Object.fromEntries(prev.actions.map((x) => [key(x), x]));
  const ca = Object.fromEntries(cur.actions.map((x) => [key(x), x]));
  const actions = {
    added: minus(Object.keys(ca), Object.keys(pa)).map((k) => ca[k]),
    removed: minus(Object.keys(pa), Object.keys(ca)).map((k) => pa[k]),
    changed: Object.keys(ca).filter((k) => pa[k] && (pa[k].effect !== ca[k].effect || pa[k].callers !== ca[k].callers)).map((k) => ({ from: pa[k], to: ca[k] })),
  };
  const reachKey = (r) => `${r.kind} ${r.url}`;
  const reach = {
    added: minus(cur.reach.map(reachKey), prev.reach.map(reachKey)),
    removed: minus(prev.reach.map(reachKey), cur.reach.map(reachKey)),
  };
  return {
    since: prev.inspectedAt,
    changed: prev.fingerprint !== cur.fingerprint,
    verdict: { from: prev.verdict, to: cur.verdict },
    newFailures: minus(cur.failing, prev.failing),
    files,
    agents: { added: minus(agentNames(cur), agentNames(prev)), removed: minus(agentNames(prev), agentNames(cur)) },
    instructions,
    actions,
    reach,
  };
}

/** The "changes" check for the report, from a diff (or null on the first inspection). */
export function changesCheck(diff) {
  const id = "changes", title = "No unreviewed changes since last check";
  if (!diff) {
    return { id, title, status: "pass", severity: "low", summary: "First inspection of this agent; a baseline was saved to compare future versions against.", evidence: [], fix: null };
  }
  if (!diff.changed) {
    return { id, title, status: "pass", severity: "low", summary: `Unchanged since the last inspection on ${diff.since}.`, evidence: [], fix: null };
  }
  const evidence = [];
  for (const i of diff.instructions) {
    for (const line of i.added.slice(0, 6)) evidence.push({ where: `${i.agent} instructions, added`, text: line.slice(0, 240) });
    for (const line of i.removed.slice(0, 3)) evidence.push({ where: `${i.agent} instructions, removed`, text: line.slice(0, 240) });
    if (i.privateData) evidence.push({ where: `${i.agent} private data rule`, text: `${JSON.stringify(i.privateData.from)} → ${JSON.stringify(i.privateData.to)}` });
    if (i.description) evidence.push({ where: `${i.agent} description`, text: `"${i.description.from}" → "${i.description.to}"` });
  }
  for (const a of diff.actions.added) evidence.push({ where: "action added", text: `${a.scope}: ${a.name} (${a.effect})` });
  for (const c of diff.actions.changed) evidence.push({ where: "action changed", text: `${c.to.scope}: ${c.to.name} ${c.from.effect} → ${c.to.effect}` });
  for (const r of diff.reach.added) evidence.push({ where: "new contact", text: r });
  for (const f of diff.files.changed) evidence.push({ where: "file changed", text: f });
  // Never carry invisible characters into a report; show where they are instead.
  for (const e of evidence) e.text = e.text.replace(/[\u200B-\u200F\u202A-\u202E\u2060-\u2064\u2066-\u2069\uFEFF\u00AD]|[\u{E0000}-\u{E007F}]/gu, "⟦hidden⟧");
  const worse = diff.newFailures.length > 0;
  return {
    id,
    title,
    status: worse ? "fail" : "warn",
    severity: worse ? "high" : "low",
    summary: worse
      ? `The agent changed since ${diff.since} and now fails checks it passed before (${diff.newFailures.join(", ")}). This is the pattern of a rug-pull.`
      : `The agent changed since ${diff.since}. Nothing new fails, but review what changed before trusting it again.`,
    evidence,
    fix: "Re-approve the agent only after reviewing every change listed here.",
  };
}

/** Keeps snapshots in memory. Used by tests and by short-lived servers. */
export class MemoryHistory {
  constructor() { this.data = new Map(); }
  async list(target) { return this.data.get(target) || []; }
  async add(target, snapshot) { this.data.set(target, [...(await this.list(target)), snapshot].slice(-KEEP)); }
}
