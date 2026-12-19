/**
 * The `opencode` adapter (PRD 7.2). With OpenCode's background server running, Gremlin asks it
 * directly (./opencode-server.ts). Without it, the fallback below (spike S2) spawns the OpenCode CLI in an empty scratch
 * directory with tools disabled, parses the JSONL event stream, concatenates text parts.
 * Slower and far more expensive per call than `direct` (its system prompt alone is ~11k
 * tokens), so it is the fallback only. The served model is not observable here.
 */

import { spawn } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { ModelAdapter } from "../gremlin-brain.js";
import { createOpencodeServerAdapter, findOpencodeService } from "./opencode-server.js";

export function createOpencodeAdapter(env: NodeJS.ProcessEnv = process.env): ModelAdapter | null {
  const service = findOpencodeService(env);
  return service ? createOpencodeServerAdapter({ service, env }) : createOpencodeCliAdapter(env);
}

function createOpencodeCliAdapter(env: NodeJS.ProcessEnv): ModelAdapter {
  const model = env.GREMLIN_LLM_OPENCODE_MODEL || "nexus-fireworks/auto";

  return {
    name: "opencode-cli",
    vision: false,
    async complete(req) {
      const scratch = mkdtempSync(path.join(tmpdir(), "gremlin-brain-"));
      const prompt = `${req.system}\n\n---\n\n${req.user}\n\nOutput only the JSON.`;
      const t0 = Date.now();
      const childEnv = { ...env };
      delete childEnv.GREMLIN_LLM_API_KEY;
      return new Promise((resolve, reject) => {
        const child = spawn("opencode", ["run", "-m", model, "--format", "json", prompt], {
          cwd: scratch,
          env: { ...childEnv, GREMLIN_DISABLE_TOOLS: "1" },
          signal: req.signal,
          windowsHide: true,
        });
        let out = "";
        let err = "";
        const timer = setTimeout(() => child.kill(), req.timeoutMs);
        child.stdout.on("data", (c) => (out += c));
        child.stderr.on("data", (c) => (err += c));
        child.on("error", (e) => {
          clearTimeout(timer);
          reject(e);
        });
        child.on("close", () => {
          clearTimeout(timer);
          let text = "";
          for (const line of out.split("\n")) {
            if (!line.trim()) continue;
            try {
              const evt = JSON.parse(line);
              if (evt.type === "text" && evt.part?.text) text += evt.part.text;
            } catch {
              /* non-JSON line */
            }
          }
          if (!text && err) {
            const paused = /429|quota|allowance|rate.?limit|insufficient/i.test(err);
            return reject(new Error(paused ? "OpenCode quota exhausted" : "OpenCode request failed"));
          }
          resolve({
            text,
            servedModel: null, // not observable through the CLI
            promptTokens: null,
            completionTokens: null,
            generationMs: Date.now() - t0,
          });
        });
      });
    },
  };
}
