// Node-only: snapshot history kept as JSON files, one per target.
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { join } from "node:path";

const KEEP = 20;

/** Keeps snapshots as JSON files, one per target, for the command line. */
export class FileHistory {
  constructor(dir) { this.dir = dir; }
  path(target) { return join(this.dir, `${createHash("sha256").update(target).digest("hex").slice(0, 32)}.json`); }
  async list(target) {
    try {
      return JSON.parse(await readFile(this.path(target), "utf8")).snapshots || [];
    } catch {
      return [];
    }
  }
  async add(target, snapshot) {
    await mkdir(this.dir, { recursive: true });
    const snapshots = [...(await this.list(target)), snapshot].slice(-KEEP);
    await writeFile(this.path(target), JSON.stringify({ target, snapshots }, null, 2));
  }
}
