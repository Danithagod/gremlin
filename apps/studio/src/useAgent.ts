import { useEffect, useState, useSyncExternalStore } from "react";

/** One entry in the coding agent's session (server: packages/server/src/agent-feed.ts). */
export interface AgentItem {
  id: string;
  kind: "user" | "thinking" | "text" | "tool";
  text: string;
  name?: string;
  status?: "running" | "done" | "failed";
  output?: string;
  gremlin?: { tool: string; status: string }[];
  streaming?: boolean;
  at: number;
  endedAt?: number;
}

export interface AgentSession {
  id: string;
  title: string;
  model: string | null;
  busySince: number | null;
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
  /** The Studio's own connection to its server */
  linked: boolean;
}

type Update =
  | { type: "state"; state: Omit<AgentState, "linked"> }
  | { type: "items"; items: AgentItem[] }
  | { type: "session"; session: AgentSession | null; connected: boolean };

let state: AgentState = { source: "none", connected: false, session: null, items: [], linked: false };
const listeners = new Set<() => void>();
let source: EventSource | null = null;

function set(next: AgentState): void {
  state = next;
  for (const l of listeners) l();
}

function apply(u: Update): void {
  if (u.type === "state") return set({ ...u.state, linked: true });
  if (u.type === "session") return set({ ...state, session: u.session, connected: u.connected, source: u.connected || state.source === "opencode" ? "opencode" : state.source });
  // Items update in place, in the order they first arrived; a new one goes at the end.
  const byId = new Map(state.items.map((i, idx) => [i.id, idx]));
  const items = [...state.items];
  for (const item of u.items) {
    const idx = byId.get(item.id);
    if (idx === undefined) items.push(item);
    else items[idx] = item;
  }
  set({ ...state, items: items.slice(-400) });
}

function connect(): void {
  if (source) return;
  source = new EventSource("/api/agent/events");
  source.addEventListener("agent", (e) => {
    try {
      apply(JSON.parse((e as MessageEvent<string>).data) as Update);
    } catch {
      // A malformed message is skipped.
    }
  });
  source.onerror = () => {
    if (state.linked) set({ ...state, linked: false });
    // EventSource reconnects on its own; the server resends the whole state on reconnect.
  };
}

function subscribe(fn: () => void): () => void {
  listeners.add(fn);
  connect();
  return () => {
    listeners.delete(fn);
  };
}

/** The coding agent's live session: what it is doing and thinking. */
export function useAgent(): AgentState {
  return useSyncExternalStore(subscribe, () => state);
}

/** A clock that ticks every second while `since` is set: how long the agent has been working. */
export function useSince(since: number | null): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (since == null) return;
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [since]);
  return since == null ? 0 : Math.max(0, now - since);
}

export const duration = (ms: number): string => {
  const s = Math.floor(ms / 1000);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = String(s % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${sec}` : `${m}:${sec}`;
};
