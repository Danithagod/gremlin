/** Append-only run store on the file system (PRD 13). No database. */

import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { Finding, RunConfig } from "./types.js";
import { redact, redactDeep } from "./redact.js";
import type { RunEvent } from "./events.js";

export class RunStore {
  readonly runId: string;
  readonly root: string; // .gremlin/runs/<runId>
  private eventPath: string;
  private eventFd: number;
  private seq = 0;

  constructor(runId: string, readonly baseDir: string) {
    this.runId = runId;
    this.root = path.join(baseDir, "runs", runId);
    for (const d of ["steps", "surfaces", "findings", "video", "trace", "har"]) {
      fs.mkdirSync(path.join(this.root, d), { recursive: true });
    }
    this.eventPath = path.join(this.root, "events.jsonl");
    this.eventFd = fs.openSync(this.eventPath, "a");
  }

  static newRun(baseDir: string): RunStore {
    return new RunStore(`${new Date().toISOString().replace(/[:.]/g, "-")}-${randomUUID().slice(0, 6)}`, baseDir);
  }

  nextSeq(): number {
    return ++this.seq;
  }

  append(event: Omit<RunEvent, "runId" | "seq" | "at"> & Record<string, unknown>): void {
    const full = { ...event, runId: this.runId, seq: this.nextSeq(), at: Date.now() } as RunEvent;
    fs.writeSync(this.eventFd, `${JSON.stringify(redactDeep(full))}\n`);
  }

  stepDir(stepId: string): string {
    const d = path.join(this.root, "steps", stepId);
    fs.mkdirSync(d, { recursive: true });
    return d;
  }

  surfacePath(surfaceId: string): string {
    return path.join(this.root, "surfaces", `${surfaceId}.txt`);
  }

  writeJson(relPath: string, data: unknown): void {
    const abs = path.join(this.root, relPath);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, JSON.stringify(redactDeep(data), null, 2));
  }

  writeText(relPath: string, text: string): void {
    const abs = path.join(this.root, relPath);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, redact(text));
  }

  readEvents(): RunEvent[] {
    const text = fs.readFileSync(this.eventPath, "utf8");
    return text
      .split("\n")
      .filter((l) => l.trim())
      .map((l) => JSON.parse(l) as RunEvent);
  }

  /** Write run.json, graph.json, findings.json, ledger.json. */
  finalize(config: RunConfig, graph: unknown, findings: Finding[], ledger: unknown, totals: unknown, summaryText?: string, stopReason?: string): void {
    this.writeJson("run.json", { runId: this.runId, config, totals, summaryText, stopReason });
    this.writeJson("graph.json", graph);
    this.writeJson("findings.json", { findings });
    this.writeJson("ledger.json", { calls: ledger });
  }

  close(): void {
    fs.closeSync(this.eventFd);
  }
}

export function defaultBaseDir(cwd: string): string {
  return path.join(cwd, ".gremlin");
}

/** Hash used for cache keys and dedupe keys. */
export function stableHash(input: string): string {
  return createHash("sha1").update(input).digest("hex").slice(0, 16);
}
