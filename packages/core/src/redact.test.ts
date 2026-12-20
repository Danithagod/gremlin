import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, it } from "vitest";
import { RunStore, privateToken, privateValueOf, privateValues, redactDeep, scrubSecretValues } from "./index.js";

it("scrubs short token lookalikes, object keys and values at persistence boundaries", () => {
  const synthetic = ["fw", "x"].join("_");
  const data = { [synthetic]: [synthetic] };
  expect(JSON.stringify(redactDeep(data))).not.toContain(synthetic);
  expect(scrubSecretValues("value=ab", ["ab"])).not.toContain("ab");
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "gremlin-store-"));
  const store = RunStore.newRun(base);
  try {
    store.writeText("sample.txt", synthetic);
    store.writeJson("sample.json", data);
    store.append({ type: "log", level: "info", message: synthetic });
    for (const file of ["sample.txt", "sample.json", "events.jsonl"]) {
      expect(fs.readFileSync(path.join(store.root, file), "utf8")).not.toContain(synthetic);
    }
  } finally {
    store.close();
    fs.rmSync(base, { recursive: true });
  }
});

it("keeps a password the agent typed in memory only: a token everywhere, the value for the browser and replays", () => {
  const value = "S3cret-agent-pass";
  const token = privateToken("run-a", value);
  expect(token).toBe("[private 1]");
  expect(privateToken("run-a", value)).toBe(token);
  expect(privateToken("run-a", "another-pass")).toBe("[private 2]");
  expect(privateValueOf("run-a", token)).toBe(value);
  expect(privateValueOf("run-b", token)).toBe(token);
  expect(privateValueOf("run-a", "plain text")).toBe("plain text");
  expect(privateValues("run-a")).toEqual([value, "another-pass"]);
  // Anything that still carries the value is scrubbed on its way to a file or an event.
  expect(JSON.stringify(redactDeep({ error: `fill failed for ${value}` }))).not.toContain(value);
});
