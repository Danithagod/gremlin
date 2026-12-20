/**
 * The coding agent's session, live in the Studio (decisions, 20 Dec 2026, asked for by Danish).
 *
 * OpenCode's background server streams every session's events (`GET /api/event`): the model's
 * reasoning and messages as they are written, each tool call with its input and result, and when
 * a session starts and stops working. The feed follows the sessions working in this project's
 * folder and keeps a short history, so the Studio shows what the agent is doing and thinking as
 * it happens, not only the Gremlin calls it makes.
 *
 * - The server password is read from OpenCode's service file (as the brain does), held in memory
 *   and never sent on: the Studio sees only the feed.
 * - Every text goes through `redact()` (provider keys, tokens, passwords the agent typed) before
 *   it is kept, and long texts are cut.
 * - Without OpenCode's server (another agent, or none), the feed says so and the Studio shows
 *   Gremlin's own activity lines instead.
 */

import path from "node:path";
import { findOpencodeService } from "@gremlin/brain";

type OpencodeService = NonNullable<ReturnType<typeof findOpencodeService>>;
import { redact } from "@gremlin/core";

export type AgentItemKind = "user" | "thinking" | "text" | "tool";

export interface AgentItem {
  id: string;
  kind: AgentItemKind;
  /** The text so far: the prompt, the reasoning, the message, or the tool call's input */
  text: string;
  /** A tool's name (read, shell, execute, ...) */
  name?: string;
  status?: "running" | "done" | "failed";
  /** A tool's result, cut short */
  output?: string;
  /** The Gremlin tools a code-mode call ran, in order */
  gremlin?: { tool: string; status: string }[];
  /** Still being written */
  streaming?: boolean;
  at: number;
  endedAt?: number;
}

export interface AgentSession {
  id: string;
  title: string;
  model: string | null;
  /** When the session started working, while it works */
  busySince: number | null;
  /** When it last stopped */
  idleAt: number | null;
  outcome: string | null;
  tokens: number;
  cost: number;
}

export interface AgentState {
  source: "opencode" | "none";
  connected: boolean;
  session: AgentSession | null;
  items: AgentItem[];
}

export type AgentUpdate =
  | { type: "state"; state: AgentState }
  | { type: "items"; items: AgentItem[] }
  | { type: "session"; session: AgentSession | null; connected: boolean };

const MAX_ITEMS = 400;
const MAX_TEXT = 6000;
const MAX_OUTPUT = 800;
const FLUSH_MS = 150;
const JWT = /eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g;

const clean = (text: unknown, max = MAX_TEXT): string => {
  const s = redact(String(text ?? "")).replace(JWT, "<redacted-token>");
  return s.length > max ? s.slice(0, max) + "…" : s;
};

/** One short line for a tool call's input: the command, the path, or the code. */
export function toolInput(name: string, input: unknown): string {
  const i = (input ?? {}) as Record<string, unknown>;
  if (typeof i.command === "string") return clean(i.command, 400);
  if (typeof i.code === "string") return clean(i.code, 600);
  if (typeof i.pattern === "string") return clean(`${i.pattern}${typeof i.path === "string" ? ` in ${i.path}` : ""}`, 300);
  if (typeof i.path === "string" || typeof i.filePath === "string") return clean(i.path ?? i.filePath, 300);
  if (typeof i.query === "string") return clean(i.query, 300);
  if (typeof i.url === "string") return clean(i.url, 300);
  const json = JSON.stringify(input ?? {});
  return clean(json === "{}" ? name : json, 400);
}

/** The Gremlin tools a code-mode script calls (tools.gremlin.gremlin_observe, tools["gremlin"].gremlin_act). */
export function gremlinCalls(code: string): string[] {
  return [...code.matchAll(/\bgremlin_[a-z_]+/g)].map((m) => m[0]);
}

const norm = (dir: string) => {
  const p = path.resolve(dir).replace(/[\\/]+$/, "");
  return process.platform === "win32" ? p.toLowerCase() : p;
};

export class AgentFeed {
  /** For comparing (lower case on Windows) */
  private readonly dir: string;
  /** As written, for OpenCode's queries: its directory filter matches case */
  private readonly rawDir: string;
  /** The project folder as it appears in paths (plain or JSON-escaped), shown as "./" */
  private readonly prefix: RegExp;
  private service: OpencodeService | null = null;
  private connected = false;
  private stopped = false;
  private abort: AbortController | null = null;
  private items = new Map<string, AgentItem>();
  private sessions = new Map<string, AgentSession>();
  /** Session ids by whether they work in this project's folder */
  private ours = new Map<string, boolean>();
  private current: string | null = null;
  /** Sessions whose history before the Studio started has been read */
  private backfilled = new Set<string>();
  /** When each session's first live event arrived */
  private firstLive = new Map<string, number>();
  private listeners = new Set<(u: AgentUpdate) => void>();
  private dirty = new Set<string>();
  private sessionDirty = false;
  private timer: NodeJS.Timeout | null = null;

  constructor(projectDir: string, private readonly env: NodeJS.ProcessEnv = process.env) {
    this.dir = norm(projectDir);
    const raw = path.resolve(projectDir).replace(/[\\/]+$/, "");
    this.rawDir = raw;
    const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const forms = [raw, raw.replace(/\\/g, "\\\\"), raw.replace(/\\/g, "/")].map(esc);
    this.prefix = new RegExp(`(${forms.join("|")})(\\\\\\\\|\\\\|/)?`, "gi");
  }

  /** Paths inside the project, relative to it. */
  private rel(text: string): string {
    return text.replace(this.prefix, "./");
  }

  /** Follows OpenCode's stream until stop(), reconnecting when it drops. */
  start(): void {
    if (this.abort || this.stopped) return;
    void this.loop();
  }

  stop(): void {
    this.stopped = true;
    this.abort?.abort();
    if (this.timer) clearTimeout(this.timer);
  }

  snapshot(): AgentState {
    return {
      source: this.service ? "opencode" : "none",
      connected: this.connected,
      session: this.current ? this.sessions.get(this.current) ?? null : null,
      items: [...this.items.values()],
    };
  }

  subscribe(fn: (u: AgentUpdate) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  /**
   * Hands a message to the agent's session in this folder (the Studio's Fix button, decisions
   * 21 Dec 2026). OpenCode's "queue" delivery waits for the agent's current work to end, so a
   * fix never cuts into a turn; an idle agent starts on it at once.
   */
  async prompt(text: string): Promise<{ ok: true; sessionId: string } | { ok: false; code: "no-agent" | "refused"; message: string }> {
    const service = this.service;
    const id = this.current;
    if (!service || !id) return { ok: false, code: "no-agent", message: "No OpenCode session is open in this project." };
    try {
      const res = await fetch(`${service.url}/api/session/${encodeURIComponent(id)}/prompt?location[directory]=${encodeURIComponent(this.rawDir)}`, {
        method: "POST",
        headers: { authorization: auth(service), "content-type": "application/json" },
        body: JSON.stringify({ text, delivery: "queue" }),
        signal: AbortSignal.timeout(10_000),
      });
      if (!res.ok) return { ok: false, code: "refused", message: `OpenCode did not take the message (HTTP ${res.status}).` };
      return { ok: true, sessionId: id };
    } catch {
      return { ok: false, code: "refused", message: "OpenCode did not answer." };
    }
  }

  private async loop(): Promise<void> {
    let wait = 1000;
    while (!this.stopped) {
      this.service = findOpencodeService(this.env);
      if (!this.service) {
        this.setConnected(false);
        await sleep(10_000);
        continue;
      }
      this.abort = new AbortController();
      try {
        await this.loadSessions(this.service);
        const res = await fetch(`${this.service.url}/api/event`, {
          headers: { authorization: auth(this.service), accept: "text/event-stream" },
          signal: this.abort.signal,
        });
        if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
        this.setConnected(true);
        wait = 1000;
        const decoder = new TextDecoder();
        let buffer = "";
        for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
          buffer += decoder.decode(chunk, { stream: true });
          let cut: number;
          while ((cut = buffer.indexOf("\n\n")) >= 0) {
            const block = buffer.slice(0, cut);
            buffer = buffer.slice(cut + 2);
            const data = block.split("\n").filter((l) => l.startsWith("data:")).map((l) => l.slice(5).trimStart()).join("\n");
            if (!data) continue;
            try {
              this.handle(JSON.parse(data) as OcEvent);
            } catch {
              // One malformed event is skipped, not the stream.
            }
          }
        }
      } catch {
        // Dropped or refused: try again shortly.
      }
      this.abort = null;
      this.setConnected(false);
      if (this.stopped) break;
      await sleep(wait);
      wait = Math.min(wait * 2, 15_000);
    }
  }

  /** The folder's latest session, so the Studio knows whether the agent is working before any event. */
  private async loadSessions(service: OpencodeService): Promise<void> {
    try {
      const res = await fetch(`${service.url}/api/session?directory=${encodeURIComponent(this.rawDir)}&limit=3`, {
        headers: { authorization: auth(service) },
        signal: AbortSignal.timeout(5000),
      });
      if (!res.ok) return;
      const body = (await res.json()) as { data?: OcSession[] } | OcSession[];
      const list = Array.isArray(body) ? body : body.data ?? [];
      for (const s of [...list].reverse()) {
        if (!s?.id || !this.inFolder(s.location?.directory)) continue;
        this.ours.set(s.id, true);
        const known = this.fromOc(s);
        if (!this.current || known.busySince != null || this.sessions.get(this.current)?.busySince == null) this.current = s.id;
      }
      this.markSession();
      // Its history so far, also when it is idle and no event will come.
      if (this.current) {
        if (!this.firstLive.has(this.current)) this.firstLive.set(this.current, Date.now());
        void this.backfill(this.current);
      }
    } catch {
      // The stream still works without the list.
    }
  }

  /** A session's title, model and whether it works now, from OpenCode's record of it. */
  private fromOc(s: OcSession): AgentSession {
    const busy = typeof s.time?.busy === "number" && !(typeof s.time?.idle === "number" && s.time.idle >= s.time.busy);
    const prev = this.sessions.get(s.id);
    const next: AgentSession = {
      id: s.id,
      title: clean(s.title ?? prev?.title ?? s.id, 120),
      model: s.model ? `${s.model.providerID}/${s.model.id}` : prev?.model ?? null,
      busySince: busy ? s.time!.busy! : null,
      idleAt: typeof s.time?.idle === "number" ? s.time.idle : null,
      outcome: s.outcome ?? null,
      tokens: Math.max(tokensOf(s.tokens), prev?.tokens ?? 0),
      cost: Math.max(s.cost ?? 0, prev?.cost ?? 0),
    };
    this.sessions.set(s.id, next);
    return next;
  }

  /** A session first seen through an event (it began before the Studio): read its record once. */
  private async fetchSession(id: string): Promise<void> {
    const service = this.service;
    if (!service) return;
    try {
      const res = await fetch(`${service.url}/api/session/${encodeURIComponent(id)}?location[directory]=${encodeURIComponent(this.rawDir)}`, {
        headers: { authorization: auth(service) },
        signal: AbortSignal.timeout(5000),
      });
      if (!res.ok) return;
      const body = (await res.json()) as OcSession | { data?: OcSession };
      const s = "data" in body && body.data ? body.data : (body as OcSession);
      if (!s?.id) return;
      const prev = this.sessions.get(id);
      const next = this.fromOc(s);
      // Events seen since are newer than the record: keep what they said.
      if (prev?.busySince != null && next.busySince == null && !next.idleAt) next.busySince = prev.busySince;
      if (prev?.outcome && !s.outcome) next.outcome = prev.outcome;
      this.markSession();
    } catch {
      // The panel still shows the events.
    }
  }

  /**
   * The session's finished messages from before the first live event (the Studio usually starts a
   * few seconds into a session): the prompt, thoughts, messages and tool calls, ahead of the live ones.
   */
  private async backfill(id: string): Promise<void> {
    const service = this.service;
    if (!service || this.backfilled.has(id)) return;
    this.backfilled.add(id);
    try {
      // The list is paged: the opening messages (the prompt) and the newest ones, as many as the panel keeps.
      const page = async (query: string) => {
        const res = await fetch(`${service.url}/api/session/${encodeURIComponent(id)}/message?${query}&location[directory]=${encodeURIComponent(this.rawDir)}`, {
          headers: { authorization: auth(service) },
          signal: AbortSignal.timeout(8000),
        });
        if (!res.ok) return [];
        const body = (await res.json()) as OcMessage[] | { data?: OcMessage[] };
        return Array.isArray(body) ? body : body.data ?? [];
      };
      const [first, newest] = await Promise.all([page("order=asc&limit=2"), page("order=desc&limit=200")]);
      const byId = new Map([...first, ...newest].filter((m) => m?.id && typeof m.time?.created === "number").map((m) => [m.id, m] as const));
      const list = [...byId.values()];
      const before = this.firstLive.get(id) ?? Date.now();
      const old: AgentItem[] = [];
      for (const m of [...list].sort((a, b) => a.time!.created! - b.time!.created!)) {
        if (m.time!.created! >= before || this.items.has(`${m.id}:h0`)) continue;
        const at = m.time!.created!;
        const end = m.time?.completed;
        if (m.type === "user") {
          const text = (m.content ?? []).filter((c) => c.type === "text").map((c) => c.text ?? "").join("\n") || m.text || "";
          if (text.trim()) old.push({ id: `${m.id}:h0`, kind: "user", text: this.rel(clean(text)), at });
          continue;
        }
        if (m.type !== "assistant" || !end || end >= before) continue;
        (m.content ?? []).forEach((c, n) => {
          const hid = `${m.id}:h${n}`;
          if (c.type === "reasoning" || c.type === "text") {
            if (c.text?.trim()) old.push({ id: hid, kind: c.type === "reasoning" ? "thinking" : "text", text: this.rel(clean(c.text)), at, endedAt: end });
          } else if (c.type === "tool") {
            const input = c.state?.input;
            const code = (input as { code?: unknown } | undefined)?.code;
            const calls = typeof code === "string" ? gremlinCalls(code) : [];
            old.push({
              id: c.id ? String(c.id) : hid,
              kind: "tool",
              name: String(c.name ?? "tool"),
              text: this.rel(toolInput(String(c.name ?? "tool"), input)),
              status: c.state?.status === "error" || c.state?.status === "failed" ? "failed" : "done",
              output: this.rel(clean(outputText((c.state ?? {}) as Record<string, unknown>), MAX_OUTPUT)),
              ...(calls.length ? { gremlin: calls.map((tool) => ({ tool, status: "completed" })) } : {}),
              at,
              endedAt: end,
            });
          }
        });
      }
      if (!old.length) return;
      const live = [...this.items.entries()].filter(([key]) => !old.some((o) => o.id === key));
      this.items = new Map([...old.map((o) => [o.id, o] as const), ...live].slice(-MAX_ITEMS));
      const state = this.snapshot();
      for (const fn of this.listeners) fn({ type: "state", state });
    } catch {
      // The live entries still show.
    }
  }

  private inFolder(dir: unknown): boolean {
    if (typeof dir !== "string" || !dir) return false;
    const d = norm(dir);
    const sep = process.platform === "win32" ? "\\" : "/";
    return d === this.dir || this.dir.startsWith(d + sep) || d.startsWith(this.dir + sep);
  }

  /** Whether an event belongs to a session working in this folder. */
  private mine(e: OcEvent): string | null {
    const sid = e.data?.sessionID;
    if (typeof sid !== "string") return null;
    const dir = e.location?.directory ?? e.data?.location?.directory;
    if (typeof dir === "string") this.ours.set(sid, this.inFolder(dir));
    return this.ours.get(sid) ? sid : null;
  }

  handle(e: OcEvent): void {
    const sid = this.mine(e);
    if (!sid) return;
    const d = e.data ?? {};
    const at = typeof e.created === "number" ? e.created : Date.now();
    if (!this.firstLive.has(sid)) {
      this.firstLive.set(sid, at);
      void this.backfill(sid);
    }
    const session = this.session(sid, at);
    switch (e.type) {
      case "session.created":
        session.title = clean(d.slug ?? sid, 120);
        session.model = d.model ? `${d.model.providerID}/${d.model.id}` : session.model;
        this.current = sid;
        this.markSession();
        return;
      case "session.renamed":
        if (typeof d.title === "string") session.title = clean(d.title, 120);
        this.markSession();
        return;
      case "session.execution.started":
        session.busySince = at;
        session.outcome = null;
        this.current = sid;
        this.markSession();
        return;
      case "session.execution.succeeded":
      case "session.execution.failed":
      case "session.execution.interrupted":
        session.busySince = null;
        session.idleAt = at;
        session.outcome = e.type.slice("session.execution.".length);
        for (const item of this.items.values()) {
          if (item.streaming || item.status === "running") {
            item.streaming = false;
            if (item.status === "running") item.status = session.outcome === "succeeded" ? "done" : "failed";
            this.mark(item);
          }
        }
        this.markSession();
        return;
      case "session.usage.updated":
        session.tokens = tokensOf(d.tokens);
        session.cost = typeof d.cost === "number" ? d.cost : session.cost;
        this.markSession();
        return;
      case "session.inbox.enqueued": {
        const item = d.item as { type?: string; payload?: { text?: string } } | undefined;
        if (item?.type === "user" && item.payload?.text) this.put({ id: `${String(d.inboxID ?? at)}:u`, kind: "user", text: clean(item.payload.text), at });
        return;
      }
      case "session.reasoning.started":
      case "session.text.started":
        this.put({ id: partId(d, e.type), kind: e.type.includes("reasoning") ? "thinking" : "text", text: "", streaming: true, at });
        return;
      case "session.reasoning.delta":
      case "session.text.delta": {
        const id = partId(d, e.type);
        const item = this.items.get(id) ?? this.put({ id, kind: e.type.includes("reasoning") ? "thinking" : "text", text: "", streaming: true, at });
        item.text = clean(item.text + String(d.delta ?? ""));
        this.mark(item);
        return;
      }
      case "session.reasoning.ended":
      case "session.text.ended": {
        const id = partId(d, e.type);
        const item = this.items.get(id) ?? this.put({ id, kind: e.type.includes("reasoning") ? "thinking" : "text", text: "", at });
        if (typeof d.text === "string") item.text = clean(d.text);
        item.streaming = false;
        item.endedAt = at;
        if (!item.text.trim()) this.drop(id);
        else this.mark(item);
        return;
      }
      case "session.tool.input.started":
        this.put({ id: String(d.id), kind: "tool", name: String(d.name ?? "tool"), text: "", status: "running", at });
        return;
      case "session.tool.called": {
        const item = this.items.get(String(d.id)) ?? this.put({ id: String(d.id), kind: "tool", name: "tool", text: "", status: "running", at });
        item.text = toolInput(item.name ?? "tool", d.input);
        const code = (d.input as { code?: unknown } | undefined)?.code;
        if (typeof code === "string") {
          const calls = gremlinCalls(code);
          if (calls.length) item.gremlin = calls.map((tool) => ({ tool, status: "queued" }));
        }
        this.mark(item);
        return;
      }
      case "session.tool.progress": {
        const item = this.items.get(String(d.id));
        const calls = (d.metadata as { toolCalls?: { tool?: string; status?: string }[] } | undefined)?.toolCalls;
        if (item && Array.isArray(calls) && calls.length) {
          // Code mode names them by server: "gremlin.gremlin_act" → "gremlin_act".
          item.gremlin = calls.map((c) => ({ tool: String(c.tool ?? "tool").replace(/^.*?(gremlin_[a-z_]+)$/, "$1"), status: String(c.status ?? "") }));
          this.mark(item);
        }
        return;
      }
      case "session.tool.success":
      case "session.tool.failed":
      case "session.tool.error": {
        const item = this.items.get(String(d.id)) ?? this.put({ id: String(d.id), kind: "tool", name: "tool", text: "", at });
        item.status = e.type === "session.tool.success" ? "done" : "failed";
        item.endedAt = at;
        item.output = clean(outputText(d), MAX_OUTPUT);
        if (item.gremlin) item.gremlin = item.gremlin.map((g) => ({ ...g, status: g.status === "running" || g.status === "queued" ? (item.status === "done" ? "completed" : "error") : g.status }));
        this.mark(item);
        return;
      }
      default:
        return;
    }
  }

  private session(id: string, at: number): AgentSession {
    let s = this.sessions.get(id);
    if (!s) {
      s = { id, title: id, model: null, busySince: null, idleAt: null, outcome: null, tokens: 0, cost: 0 };
      this.sessions.set(id, s);
      this.current = id;
      void at;
      void this.fetchSession(id);
    }
    return s;
  }

  private put(item: AgentItem): AgentItem {
    this.items.set(item.id, item);
    while (this.items.size > MAX_ITEMS) {
      const oldest = this.items.keys().next().value as string;
      this.items.delete(oldest);
    }
    this.mark(item);
    return item;
  }

  private drop(id: string): void {
    this.items.delete(id);
  }

  private mark(item: AgentItem): void {
    item.text = this.rel(item.text);
    if (item.output) item.output = this.rel(item.output);
    this.dirty.add(item.id);
    this.schedule();
  }

  private markSession(): void {
    this.sessionDirty = true;
    this.schedule();
  }

  private setConnected(on: boolean): void {
    if (this.connected === on) return;
    this.connected = on;
    this.markSession();
  }

  /** Changes go out together every FLUSH_MS, so a fast stream of deltas is a few messages a second. */
  private schedule(): void {
    if (this.timer) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      const items = [...this.dirty].map((id) => this.items.get(id)).filter((i): i is AgentItem => Boolean(i));
      this.dirty.clear();
      const send = (u: AgentUpdate) => {
        for (const fn of this.listeners) fn(u);
      };
      if (this.sessionDirty) {
        this.sessionDirty = false;
        send({ type: "session", session: this.current ? this.sessions.get(this.current) ?? null : null, connected: this.connected });
      }
      if (items.length) send({ type: "items", items });
    }, FLUSH_MS);
  }
}

interface OcEvent {
  type: string;
  created?: number;
  location?: { directory?: string };
  data?: Record<string, unknown> & {
    sessionID?: string;
    location?: { directory?: string };
    model?: { id: string; providerID: string };
  };
}

interface OcMessage {
  id: string;
  type?: string;
  text?: string;
  time?: { created?: number; completed?: number };
  content?: { type?: string; id?: string; name?: string; text?: string; state?: { status?: string; input?: unknown; content?: unknown; error?: unknown } }[];
}

interface OcSession {
  id: string;
  title?: string;
  outcome?: string;
  cost?: number;
  tokens?: unknown;
  model?: { id: string; providerID: string };
  time?: { created?: number; updated?: number; busy?: number; idle?: number };
  location?: { directory?: string };
}

const auth = (s: OpencodeService) => "Basic " + Buffer.from(`opencode:${s.password}`).toString("base64");
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function partId(d: Record<string, unknown>, type: string): string {
  return `${String(d.assistantMessageID ?? "m")}:${type.includes("reasoning") ? "r" : "t"}${String(d.ordinal ?? 0)}`;
}

function tokensOf(t: unknown): number {
  const x = (t ?? {}) as { input?: number; output?: number; reasoning?: number };
  return (x.input ?? 0) + (x.output ?? 0) + (x.reasoning ?? 0);
}

function outputText(d: Record<string, unknown>): string {
  const content = d.content as { type?: string; text?: string }[] | undefined;
  if (Array.isArray(content)) {
    const texts = content.filter((c) => c?.type === "text" && typeof c.text === "string").map((c) => c.text!);
    const images = content.filter((c) => c?.type === "image").length;
    return texts.join("\n") + (images ? `\n[${images} picture${images === 1 ? "" : "s"}]` : "");
  }
  if (typeof d.error === "string") return d.error;
  if (d.error && typeof d.error === "object") return String((d.error as { message?: unknown }).message ?? JSON.stringify(d.error));
  return typeof d.output === "string" ? d.output : "";
}
