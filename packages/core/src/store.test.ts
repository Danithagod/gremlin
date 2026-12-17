/**
 * Run ids are folder names, so what counts as one is a security boundary; and the run
 * folder carries a running.json marker while a process is working on it (audit P2).
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { RunStore, isRunId, startedAtOfRunId } from "./store.js";

const tmpDirs: string[] = [];
afterEach(() => {
  for (const d of tmpDirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

describe("isRunId", () => {
  it("accepts every id RunStore.newRun produces", () => {
    const base = fs.mkdtempSync(path.join(os.tmpdir(), "gremlin-id-"));
    tmpDirs.push(base);
    for (let i = 0; i < 20; i++) expect(isRunId(RunStore.newRun(base).runId)).toBe(true);
  });

  it("refuses anything that could be a path", () => {
    for (const bad of ["../x", "..\\x", "a/b", "a\\b", "a.b", "..", ".", "", "run id", "x%2Fy", null, undefined, 42]) {
      expect(isRunId(bad), String(bad)).toBe(false);
    }
  });
});

describe("startedAtOfRunId", () => {
  it("reads the start time back from the id", () => {
    expect(startedAtOfRunId("2026-12-17T09-00-00-000Z-done99")).toBe(Date.parse("2026-12-17T09:00:00.000Z"));
  });

  it("returns null for ids it did not write", () => {
    expect(startedAtOfRunId("not-a-run-id")).toBeNull();
    expect(startedAtOfRunId("2026-12-17T09-00-00-000Z")).toBeNull();
  });
});

describe("running.json", () => {
  it("is written at run start and removed when the run finalizes or closes", () => {
    const base = fs.mkdtempSync(path.join(os.tmpdir(), "gremlin-run-"));
    tmpDirs.push(base);

    const finalized = RunStore.newRun(base);
    const marker = path.join(finalized.root, "running.json");
    expect(fs.existsSync(marker)).toBe(true);
    expect(JSON.parse(fs.readFileSync(marker, "utf8")).pid).toBe(process.pid);
    finalized.finalize({ url: "http://127.0.0.1:3000/" } as never, {}, [], [], {});
    expect(fs.existsSync(marker)).toBe(false);
    finalized.close();

    const closed = RunStore.newRun(base);
    const marker2 = path.join(closed.root, "running.json");
    expect(fs.existsSync(marker2)).toBe(true);
    closed.close();
    expect(fs.existsSync(marker2)).toBe(false);
  });
});
