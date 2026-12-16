import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, it } from "vitest";
import { RunStore, redactDeep, scrubSecretValues } from "./index.js";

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
