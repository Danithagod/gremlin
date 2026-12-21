import { memo, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Brain, CheckCircle2, ChevronRight, Code2, FileText, Globe, Loader2, MessageSquare, Search, Terminal, User, XCircle, type LucideIcon } from "lucide-react";
import { duration, useAgent, useSince, type AgentItem } from "@/useAgent";
import { cn } from "@/lib/utils";

const TOOL_ICONS: Record<string, LucideIcon> = {
  shell: Terminal,
  bash: Terminal,
  read: FileText,
  write: FileText,
  edit: FileText,
  grep: Search,
  glob: Search,
  search: Search,
  execute: Code2,
  webfetch: Globe,
};

const TOOL_NAMES: Record<string, string> = { shell: "Shell", bash: "Shell", read: "Read", write: "Write", edit: "Edit", grep: "Search", glob: "Files", search: "Tools", execute: "Script", webfetch: "Web" };

/** Gremlin's own name for a tool call: "gremlin.gremlin_observe" → "observe". */
const short = (tool: string) => tool.replace(/^.*?gremlin_/, "");

/** What a Gremlin call did, from its result: the action, the finding, or the page. */
function gremlinSummary(output = ""): string {
  const pick = (key: string) => new RegExp(`"${key}":"((?:[^"\\\\]|\\\\.)*)"`).exec(output)?.[1]?.replace(/\\"/g, '"');
  return pick("actionLabel") ?? pick("title") ?? pick("studioUrl") ?? pick("url") ?? "";
}

function ToolRow({ item }: { item: AgentItem }) {
  const [open, setOpen] = useState(false);
  const gremlin = item.gremlin?.filter((g) => g.tool.includes("gremlin_")) ?? [];
  const did = gremlin.length ? gremlinSummary(item.output) : "";
  const Icon = gremlin.length ? Code2 : (TOOL_ICONS[item.name ?? ""] ?? Code2);
  const name = gremlin.length ? "Gremlin" : (TOOL_NAMES[item.name ?? ""] ?? item.name ?? "Tool");
  const took = item.endedAt ? item.endedAt - item.at : null;
  const running = item.status === "running";
  return (
    <div className={cn("rounded-[10px] border-[1.5px] bg-card", gremlin.length ? "border-primer" : "border-border")}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="flex w-full min-w-0 items-start gap-2 px-2.5 py-2 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <Icon className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" aria-hidden />
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-1.5 text-[12px] font-semibold">
            {name}
            {gremlin.length > 0 && (
              <span className="flex min-w-0 flex-wrap gap-1 font-normal">
                {gremlin.map((g, i) => (
                  <span
                    key={i}
                    className={cn(
                      "rounded-[6px] px-1.5 py-px font-mono text-[10.5px]",
                      g.status === "running" ? "bg-primer/60 text-foreground" : g.status === "error" ? "bg-destructive/15 text-destructive" : g.status === "queued" ? "bg-muted text-muted-foreground" : "bg-muted text-foreground",
                    )}
                  >
                    {short(g.tool)}
                  </span>
                ))}
              </span>
            )}
          </span>
          {!gremlin.length && item.text && <span className="mt-0.5 block truncate font-mono text-[11px] leading-snug text-muted-foreground [overflow-wrap:anywhere]">{item.text}</span>}
          {did && <span className="mt-0.5 line-clamp-1 block text-[12px] leading-snug text-foreground/85 [overflow-wrap:anywhere]">{did}</span>}
        </span>
        <span className="flex shrink-0 items-center gap-1 text-[11px] text-muted-foreground tabular-nums">
          {took != null && <span>{took < 1000 ? `${took} ms` : `${(took / 1000).toFixed(1)} s`}</span>}
          {running ? <Loader2 className="size-3.5 animate-spin" aria-label="Running" /> : item.status === "failed" ? <XCircle className="size-3.5 text-destructive" aria-label="Failed" /> : <CheckCircle2 className="size-3.5 text-success" aria-label="Done" />}
          <ChevronRight className={cn("size-3.5 transition-transform", open && "rotate-90")} aria-hidden />
        </span>
      </button>
      {open && (
        <div className="space-y-2 border-t-[1.5px] border-border px-2.5 py-2">
          {item.text && <pre className="max-h-48 overflow-auto font-mono text-[11px] leading-snug whitespace-pre-wrap [overflow-wrap:anywhere]">{item.text}</pre>}
          {item.output ? (
            <pre className="max-h-56 overflow-auto rounded-[8px] bg-muted p-2 font-mono text-[11px] leading-snug whitespace-pre-wrap text-muted-foreground [overflow-wrap:anywhere]">{item.output}</pre>
          ) : running ? (
            <p className="text-[11.5px] text-muted-foreground">Waiting for the result…</p>
          ) : null}
        </div>
      )}
    </div>
  );
}

function ThinkingRow({ item }: { item: AgentItem }) {
  const [open, setOpen] = useState(false);
  const long = item.text.length > 160;
  return (
    <div className="flex items-start gap-2 px-[11.5px]">
      <Brain className="mt-[3px] size-3 shrink-0 text-muted-foreground" aria-hidden />
      <div className="min-w-0 flex-1">
        <p className={cn("text-[11.5px] leading-snug whitespace-pre-wrap text-muted-foreground [overflow-wrap:anywhere]", !open && "line-clamp-2")}>
          {item.text}
          {item.streaming && <span className="ml-0.5 inline-block h-3 w-1.5 animate-pulse bg-muted-foreground/60 align-middle" aria-hidden />}
        </p>
        {long && !item.streaming && (
          <button type="button" onClick={() => setOpen((v) => !v)} className="mt-0.5 text-[11.5px] font-semibold text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring">
            {open ? "Show less" : "Show all"}
          </button>
        )}
      </div>
    </div>
  );
}

const Row = memo(function Row({ item }: { item: AgentItem }) {
  if (isEmptyCall(item)) return null;
  if (item.kind === "tool") return <ToolRow item={item} />;
  if (item.kind === "thinking") return <ThinkingRow item={item} />;
  if (item.kind === "user") return <UserRow item={item} />;
  return <MessageRow item={item} />;
});

function MessageRow({ item }: { item: AgentItem }) {
  const [open, setOpen] = useState(false);
  const long = !item.streaming && (item.text.length > 320 || item.text.split("\n").length > 5);
  return (
    <div className="flex items-start gap-2 px-[11.5px]">
      <MessageSquare className="mt-[3px] size-3.5 shrink-0 text-foreground" aria-hidden />
      <div className="min-w-0 flex-1">
        <p className={cn("text-[13px] leading-relaxed whitespace-pre-wrap [overflow-wrap:anywhere]", long && !open && "line-clamp-4")}>
          {item.text.replace(/\*\*(.+?)\*\*/g, "$1")}
          {item.streaming && <span className="ml-0.5 inline-block h-3 w-1.5 animate-pulse bg-foreground/60 align-middle" aria-hidden />}
        </p>
        {long && (
          <button type="button" onClick={() => setOpen((v) => !v)} className="mt-0.5 text-[11.5px] font-semibold text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring">
            {open ? "Show less" : "Show all"}
          </button>
        )}
      </div>
    </div>
  );
}


/** What each of the agent's own tools does, for the folded summary. */
const WORK_KIND: Record<string, "read" | "edit" | "run" | "search" | "web"> = {
  read: "read", write: "edit", edit: "edit", shell: "run", bash: "run", execute: "run",
  grep: "search", glob: "search", search: "search", webfetch: "web",
};

const isGremlinCall = (item: AgentItem) => item.kind === "tool" && (item.gremlin?.some((g) => g.tool.includes("gremlin_")) ?? false);
/** A call that began before the Studio did, with nothing to show. */
const isEmptyCall = (item: AgentItem) => item.kind === "tool" && (item.name ?? "tool") === "tool" && !item.text && !item.gremlin?.length;
const firstLine = (text = "") => text.split("\n").find((l) => l.trim())?.trim() ?? "";
const fileName = (text = "") => firstLine(text).split(/[\\/]/).pop() ?? "";
const counted = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

type Block = { kind: "item"; item: AgentItem } | { kind: "work"; id: string; items: AgentItem[] };

/**
 * The feed keeps what a person follows: their messages, the agent's messages and its Gremlin
 * calls. The steps in between (thinking, reading, searching, commands, edits) fold into one line
 * per stretch, opened on a click (decisions, 21 Dec 2026).
 */
function blocksOf(items: AgentItem[]): Block[] {
  const blocks: Block[] = [];
  let work: AgentItem[] = [];
  let carried: AgentItem[] = [];
  const flush = () => {
    // Thoughts alone, finished, wait for the next steps rather than taking a line of their own.
    if (work.length && work.every((i) => i.kind === "thinking" && !i.streaming)) {
      carried.push(...work);
      work = [];
      return;
    }
    if (work.length) blocks.push({ kind: "work", id: (carried[0] ?? work[0])!.id, items: [...carried, ...work] });
    if (work.length) carried = [];
    work = [];
  };
  for (const item of items) {
    if (isEmptyCall(item)) continue;
    if (item.kind === "thinking" || (item.kind === "tool" && !isGremlinCall(item))) {
      work.push(item);
      continue;
    }
    flush();
    blocks.push({ kind: "item", item });
  }
  flush();
  if (carried.length) blocks.push({ kind: "work", id: carried[0]!.id, items: carried });
  return blocks;
}

function WorkGroup({ items }: { items: AgentItem[] }) {
  const [open, setOpen] = useState(false);
  const tools = items.filter((i) => i.kind === "tool");
  const of = (k: string) => tools.filter((t) => (WORK_KIND[t.name ?? ""] ?? "other") === k);
  const thoughts = items.filter((i) => i.kind === "thinking").length;
  const edited = [...new Set(of("edit").map((t) => fileName(t.text)).filter(Boolean))];
  const parts = [
    thoughts ? counted(thoughts, "thought", "thoughts") : "",
    of("read").length ? `read ${counted(of("read").length, "file", "files")}` : "",
    edited.length ? `edited ${edited.slice(0, 3).join(", ")}${edited.length > 3 ? ` and ${edited.length - 3} more` : ""}` : of("edit").length ? counted(of("edit").length, "edit", "edits") : "",
    of("search").length ? counted(of("search").length, "search", "searches") : "",
    of("run").length ? counted(of("run").length, "command", "commands") : "",
    of("web").length ? counted(of("web").length, "web page", "web pages") : "",
    of("other").length ? counted(of("other").length, "other step", "other steps") : "",
  ].filter(Boolean);
  const failed = tools.filter((t) => t.status === "failed").length;
  let live: AgentItem | undefined;
  for (let i = items.length - 1; i >= 0 && !live; i--) if (items[i]!.status === "running" || items[i]!.streaming) live = items[i];
  const liveText = live
    ? live.kind === "thinking"
      ? `Thinking: ${live.text.trim().split("\n").filter(Boolean).at(-1) ?? ""}`
      : `${TOOL_NAMES[live.name ?? ""] ?? live.name ?? "Tool"} ${firstLine(live.text)}`
    : "";
  const summary = parts.join(" · ");
  return (
    <div className="rounded-[10px] border-[1.5px] border-dashed border-border">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="flex w-full min-w-0 items-center gap-2 px-2.5 py-1.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        {live ? <Loader2 className="size-3.5 shrink-0 animate-spin text-muted-foreground" aria-label="Working" /> : <Brain className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />}
        <span className="min-w-0 flex-1">
          <span className="block text-[12px] text-muted-foreground">
            {summary.charAt(0).toUpperCase() + summary.slice(1)}
            {failed > 0 && <span className="text-destructive"> · {failed} failed</span>}
          </span>
          {live && <span className="mt-0.5 block truncate font-mono text-[11px] text-foreground/80">{liveText}</span>}
        </span>
        <ChevronRight className={cn("size-3.5 shrink-0 text-muted-foreground transition-transform", open && "rotate-90")} aria-hidden />
      </button>
      {open && (
        <div className="space-y-2 border-t-[1.5px] border-dashed border-border px-1.5 py-2">
          {items.map((item) => (
            <Row key={item.id} item={item} />
          ))}
        </div>
      )}
    </div>
  );
}

function UserRow({ item }: { item: AgentItem }) {
  const [open, setOpen] = useState(false);
  const long = item.text.length > 240 || item.text.split("\n").length > 3;
  return (
    <div className="rounded-[10px] bg-muted px-2.5 py-2">
      <span className="annotation flex items-center gap-1">
        <User className="size-3" aria-hidden /> You
      </span>
      <p className={cn("mt-1 text-[12.5px] leading-relaxed whitespace-pre-wrap [overflow-wrap:anywhere]", !open && "line-clamp-3")}>{item.text}</p>
      {long && (
        <button type="button" onClick={() => setOpen((v) => !v)} className="mt-0.5 text-[11.5px] font-semibold text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring">
          {open ? "Show less" : "Show all"}
        </button>
      )}
    </div>
  );
}

/**
 * The coding agent's session, live: its reasoning, its messages and every tool call, from
 * OpenCode's server. Without it, Gremlin's own activity lines (the agent's Gremlin calls).
 */
export function AgentPanel({ fallback = [] }: { fallback?: string[] }) {
  const agent = useAgent();
  const session = agent.session;
  const working = session?.busySince != null;
  const elapsed = useSince(session?.busySince ?? null);
  const scroller = useRef<HTMLDivElement>(null);
  const [pinned, setPinned] = useState(true);
  const count = agent.items.length;
  const last = agent.items.at(-1);
  const lastLength = last ? last.text.length + (last.output?.length ?? 0) : 0;

  // Stay on the newest entry while following; scrolling up stops following.
  useLayoutEffect(() => {
    const el = scroller.current;
    if (el && pinned) el.scrollTop = el.scrollHeight;
  }, [count, lastLength, pinned]);
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const onScroll = () => setPinned(el.scrollHeight - el.scrollTop - el.clientHeight < 48);
    el.addEventListener("scroll", onScroll, { passive: true });
    return () => el.removeEventListener("scroll", onScroll);
  }, []);

  const live = agent.source === "opencode" && agent.connected;
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 flex-wrap items-center gap-x-2 gap-y-1 px-1.5 pt-1 pb-2">
        <span className={cn("size-2 shrink-0 rounded-full", working ? "blink-dot bg-success" : live ? "bg-stone" : "bg-input")} />
        <span className="text-[13px] font-semibold">{working ? `Working · ${duration(elapsed)}` : session ? (session.outcome === "interrupted" ? "Stopped" : "Idle") : live ? "No session yet" : "Not connected"}</span>
        {session && <span className="min-w-0 flex-1 truncate text-[12.5px] text-muted-foreground" title={session.title}>{session.title}</span>}
        {session && (session.tokens > 0 || session.model) && (
          <span className="w-full truncate text-[11.5px] text-muted-foreground tabular-nums">
            {session.model ?? ""}
            {session.tokens > 0 ? ` · ${Math.round(session.tokens / 1000)}k tokens` : ""}
          </span>
        )}
      </div>
      <div ref={scroller} className="relative min-h-0 flex-1 space-y-2 overflow-y-auto px-1 pb-2">
        {count > 0 ? (
          blocksOf(agent.items).map((b) => (b.kind === "work" ? <WorkGroup key={b.id} items={b.items} /> : <Row key={b.item.id} item={b.item} />))
        ) : (
          <div className="space-y-2 px-1.5 py-2 text-[12.5px] leading-relaxed text-muted-foreground">
            <p>
              {live
                ? "When the coding agent works in this project, its thinking and every step it takes stream here as they happen."
                : "OpenCode's background server is not running, so only the agent's Gremlin calls show here. Start it with opencode service start to see the agent's thinking too."}
            </p>
            {fallback.length > 0 && (
              <ul className="space-y-1">
                {fallback.slice(-40).map((line, i) => (
                  <li key={i} className="flex items-start gap-2 text-foreground">
                    <span className="mt-1.5 size-1.5 shrink-0 rounded-full bg-primer" />
                    <span className="[overflow-wrap:anywhere]">{line}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </div>
      {!pinned && count > 0 && (
        <button
          type="button"
          onClick={() => setPinned(true)}
          className="mx-auto -mt-9 mb-1.5 flex h-7 items-center gap-1 rounded-[10px] border-[1.5px] border-border bg-card px-2.5 text-[12px] font-semibold shadow-soft outline-none hover:border-ring focus-visible:ring-2 focus-visible:ring-ring"
        >
          Jump to latest
        </button>
      )}
    </div>
  );
}

/** The header's agent pill: working, and for how long, from the session's real state. */
export function AgentStatus({ onOpen }: { onOpen?: () => void }) {
  const agent = useAgent();
  const session = agent.session;
  const working = session?.busySince != null;
  const elapsed = useSince(session?.busySince ?? null);
  if (!agent.connected || !session) return null;
  return (
    <button
      type="button"
      onClick={onOpen}
      title={session.title}
      className={cn(
        "inline-flex h-8 shrink-0 items-center gap-1.5 rounded-[10px] px-2 text-[12px] font-semibold whitespace-nowrap outline-none focus-visible:ring-2 focus-visible:ring-ring sm:px-3 sm:text-[13px]",
        working ? "bg-primer/35 text-foreground dark:bg-primer/20" : "bg-muted text-muted-foreground",
      )}
    >
      <span className={cn("size-[7px] shrink-0 rounded-full", working ? "blink-dot bg-success" : "bg-stone")} />
      <span className="hidden sm:inline">Agent</span>
      <span className="tabular-nums">{working ? `working · ${duration(elapsed)}` : "idle"}</span>
    </button>
  );
}
