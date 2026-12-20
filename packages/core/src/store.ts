/** Append-only run store on the file system (PRD 13). No database. */

import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { Finding, RunConfig } from "./types.js";
import { redact, redactDeep } from "./redact.js";
import type { RunEvent } from "./events.js";

/**
 * Run ids are folder names under .gremlin/runs and come only from RunStore.newRun
 * (`2026-12-17T11-06-50-811Z-e9df58`). Anything else must never reach the file system.
 */
export function isRunId(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9-]+$/.test(value);
}

/** When a run started, read back from its id. Null when the id is not a RunStore id. */
export function startedAtOfRunId(runId: string): number | null {
  // 2026-12-17T09-00-00-000Z-done99 (RunStore ids end in six hex chars; any suffix after Z- is fine)
  const m = /^(\d{4}-\d{2}-\d{2})T(\d{2})-(\d{2})-(\d{2})-(\d{3})Z-/.exec(runId);
  if (!m) return null;
  const at = Date.parse(`${m[1]}T${m[2]}:${m[3]}:${m[4]}.${m[5]}Z`);
  return Number.isNaN(at) ? null : at;
}

export class RunStore {
  readonly runId: string;
  readonly root: string; // .gremlin/runs/<runId>
  private eventPath: string;
  private eventFd: number;
  private seq = 0;
  private open = true;

  constructor(runId: string, readonly baseDir: string) {
    this.runId = runId;
    this.root = path.join(baseDir, "runs", runId);
    for (const d of ["steps", "surfaces", "findings", "video", "trace", "har"]) {
      fs.mkdirSync(path.join(this.root, d), { recursive: true });
    }
    this.eventPath = path.join(this.root, "events.jsonl");
    this.eventFd = fs.openSync(this.eventPath, "a");
    // Present while this process is working on the run; a reader that finds no run.json and
    // a dead pid knows the run was interrupted rather than finished cleanly.
    fs.writeFileSync(path.join(this.root, "running.json"), JSON.stringify({ pid: process.pid, startedAt: Date.now() }));
  }

  static newRun(baseDir: string): RunStore {
    return new RunStore(`${new Date().toISOString().replace(/[:.]/g, "-")}-${randomUUID().slice(0, 6)}`, baseDir);
  }

  private clearRunning(): void {
    try {
      fs.rmSync(path.join(this.root, "running.json"), { force: true });
    } catch {
      // best effort
    }
  }

  nextSeq(): number {
    return ++this.seq;
  }

  /** False once close() ran: later events go through appendRunEvent instead. */
  isOpen(): boolean {
    return this.open;
  }

  /** Write one event and return it as written (with runId, seq and at). */
  append(event: Omit<RunEvent, "runId" | "seq" | "at"> & Record<string, unknown>): RunEvent {
    const full = redactDeep({ ...event, runId: this.runId, seq: this.nextSeq(), at: Date.now() } as RunEvent);
    fs.writeSync(this.eventFd, `${JSON.stringify(full)}\n`);
    return full;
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
    this.clearRunning();
  }

  close(): void {
    this.open = false;
    fs.closeSync(this.eventFd);
    this.clearRunning();
  }
}

export function defaultBaseDir(cwd: string): string {
  return path.join(cwd, ".gremlin");
}

/** Hash used for cache keys and dedupe keys. */
export function stableHash(input: string): string {
  return createHash("sha1").update(input).digest("hex").slice(0, 16);
}

/**
 * Append one event to a run whose RunStore is closed or lives in another process: a finished
 * run, or a CLI run the server only reads. The seq continues from the file's last event, so
 * readers that resume after a seq see it. Returns the event as written, or null when the run
 * has no event log.
 */
export function appendRunEvent(
  runRoot: string,
  event: Omit<RunEvent, "runId" | "seq" | "at"> & Record<string, unknown>,
): RunEvent | null {
  const file = path.join(runRoot, "events.jsonl");
  if (!fs.existsSync(file)) return null;
  const full = { ...event, runId: path.basename(runRoot), seq: lastSeq(file) + 1, at: Date.now() } as RunEvent;
  const safe = redactDeep(full);
  fs.appendFileSync(file, `${JSON.stringify(safe)}\n`);
  return safe;
}

/** The seq of the last complete event in an event log (0 when there is none). */
function lastSeq(file: string): number {
  const size = fs.statSync(file).size;
  if (!size) return 0;
  const length = Math.min(size, 64 * 1024);
  const buf = Buffer.alloc(length);
  const fd = fs.openSync(file, "r");
  try {
    fs.readSync(fd, buf, 0, length, size - length);
  } finally {
    fs.closeSync(fd);
  }
  const lines = buf.toString("utf8").split("\n").filter((l) => l.trim());
  for (let i = lines.length - 1; i >= 0; i--) {
    try {
      const seq = Number((JSON.parse(lines[i]!) as { seq?: unknown }).seq);
      if (Number.isFinite(seq)) return seq;
    } catch {
      // a partial first line of the window, or a line cut mid-write: try the one before
    }
  }
  return 0;
}

/**
 * Read an event log from a byte offset: the complete lines after it, and the offset to read
 * from next time (a line still being written is left for the next read).
 */
export function readRunEventsFrom(file: string, offset: number): { events: Record<string, unknown>[]; offset: number } {
  if (!fs.existsSync(file)) return { events: [], offset };
  const size = fs.statSync(file).size;
  if (size <= offset) return { events: [], offset: Math.min(offset, size) };
  const buf = Buffer.alloc(size - offset);
  const fd = fs.openSync(file, "r");
  try {
    fs.readSync(fd, buf, 0, buf.length, offset);
  } finally {
    fs.closeSync(fd);
  }
  const end = buf.lastIndexOf(0x0a);
  if (end < 0) return { events: [], offset };
  const events: Record<string, unknown>[] = [];
  for (const line of buf.subarray(0, end).toString("utf8").split("\n")) {
    if (!line.trim()) continue;
    try {
      events.push(JSON.parse(line) as Record<string, unknown>);
    } catch {
      // skip a malformed line; the rest still apply
    }
  }
  return { events, offset: offset + end + 1 };
}
