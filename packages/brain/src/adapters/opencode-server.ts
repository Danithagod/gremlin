/**
 * The `opencode` adapter through OpenCode's background server (decisions, 20 Dec 2026).
 *
 * OpenCode 2.6 keeps one server running per user (`opencode service`). Its address and password
 * are in `<state>/opencode/service.json`. Gremlin asks that server for each answer, so the model
 * calls go through the user's own OpenCode login and provider settings, with no separate
 * GREMLIN_LLM_API_KEY.
 *
 * - Gremlin writes its own folder with an `opencode.json` that adds one model entry, `gremlin`, on
 *   top of the user's provider (temperature 0, a seed and JSON mode in its request body), plus a
 *   hidden agent with no tools. A folder per config version: OpenCode loads a new folder on first
 *   use, and Gremlin never reloads locations (that would interrupt the user's own sessions).
 * - Each answer is `POST /api/session/{id}/generate`, which reads the session's context without
 *   adding to its history. The endpoint takes no output cap, so the model entry declares a ladder
 *   of caps as variants (each also with reasoning off, for the retry after a truncated answer) and
 *   each call goes to the session of the smallest cap that fits its task. Without caps, answers ran
 *   long: spec-surface averaged 7k tokens against 4-5k direct, and 5 of 22 hit the 20 s timeout.
 *   Sessions have fixed ids, are opened on first use, reused across runs and archived, so they stay
 *   out of the user's list.
 * - The response says nothing about which model the router chose, so `servedModel` names the
 *   model asked for, marked as through OpenCode. Token counts and prompt-cache hits are reported.
 *
 * Never prints or returns the server password or the provider key.
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import type { ModelAdapter } from "../gremlin-brain.js";

export interface OpencodeService {
  url: string;
  password: string;
}

const AGENT = "gremlin-brain";
const MODEL_KEY = "gremlin";
/** Output caps offered as variants: the tasks' caps and their doubles (a truncated answer is retried with twice the cap). */
export const OPENCODE_CAPS = [1000, 1500, 2500, 3000, 3500, 5000, 6000, 7000, 12000, 16000, 32000] as const;

/** The variant for a call: the smallest cap at or above the task's, with reasoning off when asked. */
export function capVariant(maxTokens: number, reasoningOff: boolean): { id: string; cap: number } {
  const cap = OPENCODE_CAPS.find((c) => c >= maxTokens) ?? OPENCODE_CAPS[OPENCODE_CAPS.length - 1]!;
  return { id: `c${cap}${reasoningOff ? "n" : ""}`, cap };
}

/** The running OpenCode background server, from its service file, or null. */
export function findOpencodeService(env: NodeJS.ProcessEnv = process.env): OpencodeService | null {
  const stateHome = env.XDG_STATE_HOME || path.join(os.homedir(), ".local", "state");
  const file = path.join(stateHome, "opencode", "service.json");
  try {
    const raw = JSON.parse(fs.readFileSync(file, "utf8")) as { url?: unknown; password?: unknown; pid?: unknown };
    if (typeof raw.url !== "string" || typeof raw.password !== "string" || !/^https?:\/\//.test(raw.url)) return null;
    if (typeof raw.pid === "number" && !processAlive(raw.pid)) return null;
    return { url: raw.url.replace(/\/+$/, ""), password: raw.password };
  } catch {
    return null;
  }
}

function processAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    // EPERM: the process exists but belongs to someone else.
    return (e as NodeJS.ErrnoException).code === "EPERM";
  }
}

/** provider/model, e.g. nexus-fireworks/auto. */
function parseModel(spec: string): { providerID: string; modelID: string } {
  const at = spec.indexOf("/");
  if (at <= 0 || at === spec.length - 1) throw new Error(`GREMLIN_LLM_OPENCODE_MODEL must look like provider/model, not "${spec}"`);
  return { providerID: spec.slice(0, at), modelID: spec.slice(at + 1) };
}

/** Gremlin's folder-local OpenCode config: one model entry with fixed settings, one agent with no tools. */
export function gremlinOpencodeConfig(model: { providerID: string; modelID: string }, seed: number) {
  return {
    $schema: "https://opencode.ai/config.json",
    providers: {
      [model.providerID]: {
        models: {
          [MODEL_KEY]: {
            modelID: model.modelID,
            name: "Gremlin tasks",
            capabilities: { tools: false, input: ["text", "image"], output: ["text"] },
            // Same settings as the direct adapter. Checked live (20 Dec 2026) that a model entry's
            // body reaches the provider and an agent's does not.
            body: { temperature: 0, seed, response_format: { type: "json_object" } },
            variants: OPENCODE_CAPS.flatMap((cap) => [
              { id: `c${cap}`, body: { max_tokens: cap } },
              { id: `c${cap}n`, body: { max_tokens: cap, reasoning_effort: "none" } },
            ]),
          },
        },
      },
    },
    agents: {
      [AGENT]: {
        description: "Gremlin's model tasks. No tools.",
        mode: "primary",
        hidden: true,
        model: `${model.providerID}/${MODEL_KEY}`,
        system: "You answer one task for Gremlin, a web app tester. Follow the task's instructions exactly.",
        // No tools: without this every tool definition rides along (about 12k prompt tokens).
        permissions: [{ action: "*", resource: "*", effect: "deny" }],
      },
    },
  };
}

export interface OpencodeServerAdapterOptions {
  service: OpencodeService;
  env?: NodeJS.ProcessEnv;
  /** Parent of Gremlin's config folders (default: the system temp folder). */
  baseDir?: string;
  /** How long to wait for OpenCode to load Gremlin's folder. */
  setupTimeoutMs?: number;
}

export function createOpencodeServerAdapter(opts: OpencodeServerAdapterOptions): ModelAdapter {
  const env = opts.env ?? process.env;
  const { url, password } = opts.service;
  const spec = env.GREMLIN_LLM_OPENCODE_MODEL || "nexus-fireworks/auto";
  const model = parseModel(spec);
  const seedRaw = Number.parseInt(env.GREMLIN_LLM_SEED ?? "", 10);
  const config = gremlinOpencodeConfig(model, Number.isFinite(seedRaw) ? seedRaw : 7);
  const text = `${JSON.stringify(config, null, 2)}\n`;
  const version = createHash("sha256").update(text).digest("hex").slice(0, 10);
  const dir = path.join(opts.baseDir ?? path.join(os.tmpdir(), "gremlin-opencode"), version);
  const auth = `Basic ${Buffer.from(`opencode:${password}`).toString("base64")}`;
  const where = `location[directory]=${encodeURIComponent(dir)}`;
  const setupTimeoutMs = opts.setupTimeoutMs ?? 15_000;

  const hide = (s: string) => s.replaceAll(password, "[redacted]").replace(/fw_[A-Za-z0-9]+/g, "[redacted]");

  async function request(method: string, p: string, body?: unknown, signal?: AbortSignal): Promise<{ status: number; json: any; text: string }> {
    let res: Response;
    try {
      res = await fetch(url + p, {
        method,
        signal,
        headers: { Authorization: auth, "Content-Type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    } catch (e) {
      if ((e as Error).name === "AbortError" || (e as Error).name === "TimeoutError") throw e;
      throw new Error("OpenCode server not reachable. Start it with: opencode service start");
    }
    const raw = await res.text();
    let json: any = null;
    try {
      json = JSON.parse(raw);
    } catch {
      /* not JSON */
    }
    return { status: res.status, json, text: hide(raw) };
  }

  function writeConfig() {
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, "opencode.json");
    let current = "";
    try {
      current = fs.readFileSync(file, "utf8");
    } catch {
      /* first time */
    }
    if (current === text) return;
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, text);
    fs.renameSync(tmp, file);
  }

  async function waitForAgent() {
    const until = Date.now() + setupTimeoutMs;
    for (;;) {
      const res = await request("GET", `/api/agent?${where}`, undefined, AbortSignal.timeout(5000));
      if (res.status === 401) throw new Error("HTTP 401 (OpenCode refused the password in its service file)");
      if (res.status === 200 && (res.json?.data ?? []).some((a: { id?: string }) => a.id === AGENT)) return;
      if (Date.now() > until) throw new Error("OpenCode did not load Gremlin's agent");
      await new Promise((r) => setTimeout(r, 300));
    }
  }

  async function openSession(variant: string): Promise<string> {
    const id = `ses_gremlin${version}${variant}`;
    const res = await request("POST", "/api/session", {
      id,
      title: `Gremlin model tasks (${variant})`,
      agent: AGENT,
      location: { directory: dir },
      model: { id: MODEL_KEY, providerID: model.providerID, variant },
      permissions: [{ action: "*", resource: "*", effect: "deny" }],
    }, AbortSignal.timeout(5000));
    if (res.status !== 200 || res.json?.data?.id !== id) throw new Error(`HTTP ${res.status} (OpenCode could not open Gremlin's session)`);
    // An agent OpenCode does not know is replaced by its default agent, with all its tools.
    if (res.json.data.agent !== AGENT) throw new Error("OpenCode opened Gremlin's session without Gremlin's agent");
    await request("PATCH", `/api/session/${id}`, { archived: true }, AbortSignal.timeout(5000));
    return id;
  }

  let ready: Promise<void> | null = null;
  const sessions = new Map<string, Promise<string>>();
  function session(variant: string): Promise<string> {
    ready ??= (async () => {
      writeConfig();
      await waitForAgent();
    })().catch((e) => {
      ready = null; // try again on the next call
      throw e;
    });
    let open = sessions.get(variant);
    if (!open) {
      open = ready.then(() => openSession(variant)).catch((e) => {
        sessions.delete(variant);
        throw e;
      });
      sessions.set(variant, open);
    }
    return open;
  }

  return {
    name: "opencode",
    vision: true,
    async complete(req) {
      const t0 = Date.now();
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), req.timeoutMs);
      const signal = req.signal ? AbortSignal.any([req.signal, controller.signal]) : controller.signal;
      try {
        const variant = capVariant(req.maxTokens, req.reasoningEffort === "none");
        const id = await session(variant.id);
        const res = await request("POST", `/api/session/${id}/generate`, {
          prompt: `${req.system}\n\n---\n\n${req.user}`,
          ...(req.images?.length
            ? { files: req.images.map((img, i) => ({ uri: `data:${img.mime};base64,${img.base64}`, name: `screenshot-${i + 1}.${img.mime.split("/")[1] ?? "png"}` })) }
            : {}),
        }, signal);
        if (res.status !== 200) {
          // Do not surface the body: it may echo the request.
          const paused = /429|quota|allowance|rate.?limit|insufficient/i.test(res.text);
          throw new Error(`HTTP ${res.status}${paused ? " (quota exhausted)" : ""}`);
        }
        const data = res.json?.data as { text?: string; tokens?: { input?: number; output?: number; reasoning?: number; cache?: { read?: number } } } | undefined;
        const tokens = data?.tokens;
        const cached = tokens?.cache?.read ?? 0;
        // OpenCode does not say why generation stopped; reaching the cap means it was cut off.
        const used = tokens ? (tokens.output ?? 0) + (tokens.reasoning ?? 0) : 0;
        return {
          text: hide(data?.text ?? ""),
          servedModel: `${spec} via OpenCode`,
          promptTokens: tokens ? (tokens.input ?? 0) + cached : null,
          completionTokens: tokens ? (tokens.output ?? 0) + (tokens.reasoning ?? 0) : null,
          cachedPromptTokens: tokens ? cached : null,
          finishReason: used >= variant.cap ? "length" : null,
          generationMs: Date.now() - t0,
        };
      } finally {
        clearTimeout(timer);
      }
    },
  };
}
