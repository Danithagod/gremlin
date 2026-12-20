import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2, XCircle } from "lucide-react";
import { toast } from "sonner";
import { api } from "@/api";
import type { RunSummary } from "@/types";
import { Input } from "@/components/ui/input";
import { GremlinMark } from "@/components/GremlinMark";
import { PlanCheck } from "@/components/PlanCheck";
import { AgentPanel } from "@/components/AgentPanel";
import { AgentHome } from "@/components/AgentHome";
import { useAgent } from "@/useAgent";
import { Icon } from "@/components/icons";
import { cn } from "@/lib/utils";

/** Stagger index for the rise-in entrance cascade. */
const stagger = (i: number) => ({ "--i": i }) as CSSProperties;

type ModeId = "explore" | "mission" | "chaos" | "soak";

const MODES: { id: ModeId; label: string; what: string; icon: "map" | "flag" | "chaos" | "replay" }[] = [
  { id: "explore", label: "Explore", what: "Maps every screen and presses each control.", icon: "map" },
  { id: "mission", label: "Mission", what: "The model plans real journeys, like a checkout, and walks them.", icon: "flag" },
  { id: "chaos", label: "Chaos", what: "Double clicks, hostile input and odd window sizes.", icon: "chaos" },
  { id: "soak", label: "Soak", what: "Repeats loops to catch leaks and slowdowns.", icon: "replay" },
];

const ALL_MODES: ModeId[] = ["explore", "mission", "chaos", "soak"];

const PRESETS: { id: string; label: string; minutes: number; steps: number; calls: number; modes: ModeId[]; what: string }[] = [
  { id: "quick", label: "Quick", minutes: 2, steps: 80, calls: 1000, modes: ["explore"], what: "Maps the screens and presses every control." },
  { id: "full", label: "Full", minutes: 5, steps: 250, calls: 1000, modes: ALL_MODES, what: "Explores, walks real journeys, tries hostile input and repeats loops." },
  { id: "deep", label: "Deep", minutes: 15, steps: 700, calls: 1000, modes: ALL_MODES, what: "The full pass for three times as long, to reach deeper screens." },
];

const GUIDE: { icon: "map" | "review" | "cleared" | "bug"; title: string; text: string }[] = [
  { icon: "map", title: "Explore", text: "Opens your app, maps every screen, presses controls and fills forms with good and terrible input." },
  { icon: "review", title: "Check", text: "The model looks at each screen and writes rules that must hold. Code checks them on every step." },
  { icon: "cleared", title: "Verify", text: "Anything that breaks is replayed three times in fresh browsers. Only what reproduces counts." },
  { icon: "bug", title: "Review", text: "Watch it live, then mark each finding a bug or not. Cleared ones teach it what to ignore." },
];

function timeAgo(ms: number): string {
  const s = Math.max(0, Math.round((Date.now() - ms) / 1000));
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.round(s / 60)}m ago`;
  if (s < 86400) return `${Math.round(s / 3600)}h ago`;
  return `${Math.round(s / 86400)}d ago`;
}

/** The app a run belongs to: host plus path, so runs of one app group together. */
function appKey(url: string): string {
  try {
    const u = new URL(url);
    return u.host + (u.pathname === "/" ? "" : u.pathname);
  } catch {
    return url || "(no address)";
  }
}

function listWords(words: string[]): string {
  return words.length < 2 ? words.join("") : `${words.slice(0, -1).join(", ")} and ${words[words.length - 1]}`;
}

const Check = ({ className }: { className?: string }) => (
  <svg viewBox="0 0 12 12" className={className} fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M2.5 6.2 5 8.5 9.5 3.5" />
  </svg>
);

/** A budget field: label above a bare number, inside a 1.5px control (radius 10). */
function Gauge({ id, label, min, max, value, onChange }: { id: string; label: string; min: number; max: number; value: number; onChange: (n: number) => void }) {
  return (
    <label
      htmlFor={id}
      className="flex cursor-text flex-col gap-0.5 rounded-[10px] border-[1.5px] border-input bg-card px-2.5 py-2 transition-colors duration-150 focus-within:border-ring hover:border-ring sm:px-3"
    >
      <span className="annotation">{label}</span>
      <Input
        id={id}
        type="number"
        min={min}
        max={max}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className="h-7 rounded-none border-0 bg-transparent p-0 text-[16px] font-semibold tabular-nums shadow-none focus-visible:ring-0 dark:bg-transparent"
      />
    </label>
  );
}

const quiet =
  "rounded-[8px] px-2 py-1 text-[12.5px] font-semibold text-muted-foreground outline-none transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring";

function HowItWorks() {
  return (
    <ol className="flex flex-col gap-3.5">
      {GUIDE.map((s, i) => (
        <li key={s.title} className="grid grid-cols-[32px_minmax(0,1fr)] gap-3">
          <span className="flex size-8 items-center justify-center rounded-[10px] bg-muted text-[12px] font-bold tabular-nums">{i + 1}</span>
          <span>
            <span className="flex items-center gap-1.5 text-[14px] font-bold">
              <Icon name={s.icon} className="size-4" /> {s.title}
            </span>
            <span className="block text-[13px] leading-relaxed text-muted-foreground">{s.text}</span>
          </span>
        </li>
      ))}
    </ol>
  );
}

/** Who pointed Gremlin at the address, in words. */
const POINTED: Record<string, string> = {
  "studio-start": "chosen when the Studio started",
  agent: "set by your agent's last session",
  studio: "your last run from here",
  cli: "set by gremlin run",
};

/** An agent that stopped this recently is likely waiting on the user, not done: keep its session up. */
const RECENT_IDLE_MS = 10 * 60_000;

export function Launch({ ready, onStarted, onOpenRun }: { ready: boolean; onStarted: (run: RunSummary) => void; onOpenRun: (runId: string, followed?: boolean) => void }) {
  // The address comes from the project's target (chosen at start, or where the agent pointed
  // it), never a built-in default. It follows the target until someone types here.
  const [url, setUrl] = useState("");
  const typed = useRef(false);
  const pointed = useQuery({ queryKey: ["target"], queryFn: api.target, refetchInterval: 5000 }).data;
  const target = pointed?.target ?? null;
  // Before anything chose an address: the dev server most likely to be the app.
  const aim = target?.url ?? pointed?.suggested ?? null;
  useEffect(() => {
    if (aim && !typed.current) {
      setUrl(aim);
      setCheck({ state: "idle" });
    }
  }, [aim]);
  const [preset, setPreset] = useState("full");
  const [modes, setModes] = useState<ModeId[]>(ALL_MODES);
  const [steps, setSteps] = useState(250);
  const [minutes, setMinutes] = useState(5);
  const [modelCalls, setModelCalls] = useState(1000);
  const [auth, setAuth] = useState("");
  const [custom, setCustom] = useState(false);
  const [showGuide, setShowGuide] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [check, setCheck] = useState<{ state: "idle" | "checking" | "ok" | "bad"; text?: string }>({ state: "idle" });
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});

  const queryClient = useQueryClient();
  // Checked every few seconds, so a run the agent starts shows up, and opens, by itself.
  const runsQuery = useQuery({ queryKey: ["runs"], queryFn: api.runs, refetchInterval: 4000 });
  const runs = runsQuery.data ?? [];
  const agent = useAgent();
  const session = agent.connected ? agent.session : null;
  const working = session?.busySince != null;
  // While a coding agent works in this project, this screen shows what it is doing; the form
  // is for starting a run yourself (decision, 21 Dec 2026). A session that went idle a few
  // minutes ago is likely waiting on the user, so it stays. Once shown, the agent's session
  // stays up for this visit until someone chooses to start a run themselves.
  const recentlyIdle = session != null && !working && session.idleAt != null && Date.now() - session.idleAt < RECENT_IDLE_MS;
  const [shownAgent, setShownAgent] = useState(false);
  const [manual, setManual] = useState(false);
  useEffect(() => {
    if (working || recentlyIdle) setShownAgent(true);
  }, [working, recentlyIdle]);
  const agentHome = !manual && session != null && (working || recentlyIdle || shownAgent);
  const [side, setSide] = useState<"history" | "agent">("history");
  // The header's agent pill: back to the agent's session.
  useEffect(() => {
    const open = () => {
      if (session) setManual(false);
      setSide("agent");
    };
    window.addEventListener("gremlin:agent", open);
    return () => window.removeEventListener("gremlin:agent", open);
  }, [session]);
  // Decide what to show only once the agent's state and the run list are in, so the start form
  // never flashes up before the agent's session (or a live run the app opens instead).
  // Settled once, it stays: a dropped connection later must not blank the screen.
  const [settled, setSettled] = useState(false);
  useEffect(() => {
    if (agent.linked && ready) setSettled(true);
  }, [agent.linked, ready]);
  useEffect(() => {
    const t = setTimeout(() => setSettled(true), 1500);
    return () => clearTimeout(t);
  }, []);
  const live = runs.filter((r) => r.status === "running").sort((a, b) => b.startedAt - a.startedAt)[0] ?? null;
  const model = useQuery({ queryKey: ["status"], queryFn: api.status, staleTime: Infinity }).data ?? null;
  const modelOn = model != null && model.brain !== "off";
  const firstTime = runsQuery.isSuccess && runs.length === 0;

  const choosePreset = (id: string) => {
    const p = PRESETS.find((x) => x.id === id);
    if (!p) return;
    setPreset(id);
    setMinutes(p.minutes);
    setSteps(p.steps);
    setModelCalls(p.calls);
    setModes([...p.modes]);
  };

  const edited = () => setPreset("custom");

  const toggleMode = (m: ModeId) => {
    edited();
    // At least one mode stays on: an empty mode list would explore nothing.
    setModes((cur) => (!cur.includes(m) ? [...cur, m] : cur.length === 1 ? cur : cur.filter((x) => x !== m)));
  };

  const checkApp = async () => {
    setCheck({ state: "checking" });
    try {
      const r = await api.check(url);
      setCheck(r.ok ? { state: "ok", text: "Your app answers. Ready." } : { state: "bad", text: r.error ?? "Nothing answered." });
    } catch (err) {
      setCheck({ state: "bad", text: err instanceof Error ? err.message : String(err) });
    }
  };

  // understand: map and plan only, no testing (the same pass as gremlin_plan with a URL).
  const release = async (understand = false) => {
    setBusy(true);
    setError(null);
    try {
      // Mission follows the plan (PRD §9.11): plan its scenarios, and walk free journeys only
      // when no plan could be written.
      const sent = modes.includes("mission") ? [...modes, "plan"] : modes;
      const run = await api.startRun(understand ? { url, planOnly: true, time: 2, modelCalls, auth } : { url, modes: sent, steps, time: minutes, modelCalls, auth });
      toast.success(understand ? "Mapping the app" : "Gremlin released", { description: `${understand ? "No testing, only the plan for" : "Exploring"} ${appKey(url)}` });
      void queryClient.invalidateQueries({ queryKey: ["runs"] });
      onStarted(run);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      setError(message);
      toast.error("Could not start the run", { description: message });
    } finally {
      setBusy(false);
    }
  };

  // Run history, one group per app; the app tested most recently comes first.
  const groups = useMemo(() => {
    const byApp = new Map<string, RunSummary[]>();
    for (const r of [...runs].sort((a, b) => b.startedAt - a.startedAt)) {
      const key = appKey(r.url);
      byApp.set(key, [...(byApp.get(key) ?? []), r]);
    }
    return [...byApp.entries()];
  }, [runs]);

  const chosen = MODES.filter((m) => modes.includes(m.id)).map((m) => m.label.toLowerCase());
  const presetInfo = PRESETS.find((p) => p.id === preset);

  if (!settled) return <main className="flex min-h-0 flex-1" aria-busy="true" />;

  const sideView = agentHome ? "history" : side;
  return (
    <main className="flex min-h-0 flex-1 flex-col overflow-y-auto lg:overflow-hidden">
      <div className="grid gap-2 sm:gap-3 lg:h-full lg:grid-cols-[minmax(0,1fr)_420px] xl:grid-cols-[minmax(0,1fr)_480px]">
        {agentHome ? (
          <AgentHome
            live={live}
            onOpenRun={(runId) => onOpenRun(runId, true)}
            onStartYourself={() => setManual(true)}
            style={stagger(0)}
          />
        ) : (
        /* The one thing to do here: point it at an app and release it. */
        <section className="board rise-in flex min-w-0 flex-col p-2 lg:overflow-y-auto" style={stagger(0)}>
          <div className="m-auto flex w-full max-w-[620px] flex-col gap-5 px-3.5 py-6 sm:gap-7 sm:px-6 sm:py-10">
            <div className="flex flex-col gap-2.5">
              {manual && session && (
                <button
                  type="button"
                  onClick={() => setManual(false)}
                  className="-ml-1 inline-flex w-fit items-center gap-1.5 rounded-[8px] px-1 py-0.5 text-[13px] font-semibold text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <span className={cn("size-[7px] rounded-full", working ? "blink-dot bg-success" : "bg-stone")} />
                  Back to the agent
                </button>
              )}
              <h1 className="text-[26px] leading-[1.08] font-medium text-balance uppercase sm:text-[32px] lg:text-[36px]">Release a gremlin into your app</h1>
              <p className="text-[14px] leading-relaxed text-muted-foreground sm:text-[15px]">
                It clicks through your app like a curious, slightly malicious user and brings back what broke, each problem replayed before you see
                it.{" "}
                {!firstTime && (
                  <button
                    type="button"
                    onClick={() => setShowGuide((v) => !v)}
                    className="font-semibold text-foreground underline decoration-border underline-offset-4 hover:decoration-foreground"
                  >
                    {showGuide ? "Hide how it works" : "How it works"}
                  </button>
                )}
              </p>
              {showGuide && !firstTime && (
                <div className="mt-2 rounded-[14px] bg-paper p-3.5 sm:p-4">
                  <HowItWorks />
                </div>
              )}
            </div>

            <form
              className="flex flex-col gap-5"
              onSubmit={(e) => {
                e.preventDefault();
                void release();
              }}
            >
              <div className="flex flex-col gap-2">
                <label htmlFor="url" className="annotation">
                  App address
                </label>
                <div className="relative">
                  <span aria-hidden className="pointer-events-none absolute inset-y-0 left-0 flex w-11 items-center justify-center text-stone">
                    {check.state === "ok" ? <Check className="size-4 text-success" /> : <Icon name="live" className="size-[18px]" />}
                  </span>
                  <Input
                    id="url"
                    type="url"
                    value={url}
                    onChange={(e) => {
                      typed.current = true;
                      setUrl(e.target.value);
                      setCheck({ state: "idle" });
                    }}
                    required
                    placeholder="http://localhost:3000"
                    className="h-12 rounded-[12px] border-[1.5px] border-input bg-card pr-24 pl-11 font-mono text-[13.5px] shadow-none focus-visible:border-ring focus-visible:ring-0"
                  />
                  <button
                    type="button"
                    onClick={() => void checkApp()}
                    disabled={check.state === "checking" || !url}
                    className="absolute inset-y-1.5 right-1.5 flex items-center gap-1.5 rounded-[9px] bg-muted px-3 text-[12.5px] font-semibold outline-none transition-colors hover:bg-oat focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60"
                  >
                    {check.state === "checking" && <Loader2 className="size-3.5 animate-spin" />}
                    Check
                  </button>
                </div>
                <p
                  aria-live="polite"
                  className={cn("text-[12.5px]", check.state === "ok" ? "text-success" : check.state === "bad" ? "text-destructive" : "text-muted-foreground")}
                >
                  {check.text ??
                    (target && url === target.url
                      ? `Gremlin is pointed here (${POINTED[target.from] ?? target.from}). Check that it and its backends answer.`
                      : !target && url === pointed?.suggested
                        ? "The app this project's dev servers suggest. Check that it and its backends answer."
                        : "Start your app first, then paste its address. Only test apps you own.")}
                </p>
              </div>

              <div className="flex flex-col gap-2">
                <span className="annotation">Run size</span>
                <div role="radiogroup" aria-label="Run size" className="segmented grid grid-cols-3">
                  {PRESETS.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      role="radio"
                      aria-checked={preset === p.id}
                      onClick={() => choosePreset(p.id)}
                      className="flex h-10 items-center justify-center gap-1.5 rounded-[10px] text-[13.5px] outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      {p.label}
                      <span className="font-normal text-muted-foreground tabular-nums">{p.minutes} min</span>
                    </button>
                  ))}
                </div>
                <p className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 text-[12.5px] text-muted-foreground">
                  <span>{presetInfo ? presetInfo.what : `Your own settings: ${minutes} min, up to ${steps} steps.`}</span>
                  <button type="button" aria-expanded={custom} onClick={() => setCustom((v) => !v)} className={quiet}>
                    {custom ? "Hide settings" : "Customise"}
                  </button>
                </p>
              </div>

              {modelOn && <PlanCheck url={url} busy={busy} onUnderstand={() => void release(true)} />}

              {custom && (
                <div className="flex flex-col gap-3 rounded-[14px] bg-paper p-2.5 sm:p-3">
                  <div className="grid gap-2 sm:grid-cols-2">
                    {MODES.map((m) => {
                      const active = modes.includes(m.id);
                      return (
                        <button
                          key={m.id}
                          type="button"
                          aria-pressed={active}
                          title={active && modes.length === 1 ? "At least one mode stays on" : undefined}
                          onClick={() => toggleMode(m.id)}
                          className={cn(
                            "flex items-start gap-2.5 rounded-[12px] border-[1.5px] bg-card p-2.5 text-left outline-none transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-ring sm:p-3",
                            active ? "border-ring" : "border-transparent hover:border-input",
                          )}
                        >
                          <Icon name={m.icon} className="mt-0.5 size-[18px]" />
                          <span className="min-w-0 flex-1">
                            <span className="block text-[13.5px] font-bold">{m.label}</span>
                            <span className="block text-[12px] leading-snug text-muted-foreground">{m.what}</span>
                          </span>
                          <span
                            aria-hidden
                            className={cn(
                              "mt-0.5 flex size-4 shrink-0 items-center justify-center rounded-[4px] border-[1.5px]",
                              active ? "border-transparent bg-primer text-[#2a2826]" : "border-input",
                            )}
                          >
                            {active && <Check className="size-2.5" />}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                  <div className="grid grid-cols-3 gap-1.5 sm:gap-2">
                    <Gauge id="minutes" label="Minutes" min={1} max={60} value={minutes} onChange={(n) => { edited(); setMinutes(n); }} />
                    <Gauge id="steps" label="Steps" min={1} max={2000} value={steps} onChange={(n) => { edited(); setSteps(n); }} />
                    <Gauge id="calls" label="Model calls" min={0} max={1000} value={modelCalls} onChange={(n) => { edited(); setModelCalls(n); }} />
                  </div>
                  <label
                    htmlFor="auth"
                    className="flex cursor-text flex-col gap-0.5 rounded-[10px] border-[1.5px] border-input bg-card px-2.5 py-2 transition-colors duration-150 focus-within:border-ring hover:border-ring sm:px-3"
                  >
                    <span className="annotation">
                      Signed-in session <span className="font-normal normal-case tracking-normal">(optional, for apps behind a login)</span>
                    </span>
                    <Input
                      id="auth"
                      value={auth}
                      onChange={(e) => setAuth(e.target.value)}
                      placeholder="path/to/storage-state.json"
                      className="h-7 rounded-none border-0 bg-transparent p-0 font-mono text-[12px] shadow-none focus-visible:ring-0 dark:bg-transparent"
                    />
                  </label>
                </div>
              )}

              {error && (
                <div role="alert" className="flex items-start gap-2 rounded-[12px] border-[1.5px] border-destructive/40 bg-destructive/[0.06] px-3 py-2 text-sm text-destructive">
                  <XCircle className="mt-0.5 size-4 shrink-0" />
                  {error}
                </div>
              )}

              <div className="flex flex-col gap-3">
                <button
                  type="submit"
                  disabled={busy}
                  className="group flex h-12 w-full items-center justify-center gap-2.5 rounded-[12px] bg-primary px-4 text-primary-foreground outline-none transition-[filter] duration-150 hover:brightness-95 focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-70"
                >
                  {busy ? <Loader2 className="size-4 animate-spin" /> : <GremlinMark variant="tile" className="size-6" />}
                  <span className="text-[16px] font-bold">{busy ? "Releasing…" : "Release gremlin"}</span>
                  <Icon name="arrow" className="size-4 transition-transform duration-150 group-hover:translate-x-0.5" />
                </button>
                <p className="flex flex-wrap items-center justify-center gap-x-2 gap-y-1 text-center text-[12px] text-muted-foreground">
                  <span>
                    Up to {minutes} min: {listWords(chosen)}
                  </span>
                  <span aria-hidden>·</span>
                  <span
                    className="inline-flex items-center gap-1.5"
                    title={modelOn ? "The model looks at screens, writes rules and plans journeys." : "Start OpenCode (opencode service start) or set GREMLIN_LLM_API_KEY, then restart the Studio."}
                  >
                    <span className={cn("size-1.5 rounded-full", model == null ? "bg-stone/50" : modelOn ? "bg-success" : "bg-warning")} />
                    {model == null ? "checking model" : modelOn ? (model.brain === "opencode" ? "model connected through OpenCode" : "model connected") : "no model, code checks only"}
                  </span>
                  <span aria-hidden>·</span>
                  <span title="Delete, pay and place-order controls are left alone.">destructive controls off</span>
                </p>
                {modes.includes("mission") && model != null && !modelOn && (
                  <p className="text-center text-[12px] text-warning">Mission needs the model and will not run.</p>
                )}
              </div>
            </form>
          </div>
        </section>
        )}

        {/* Side column: run history, or on first use, how it works; beside the form, the agent too. */}
        <section aria-label={sideView === "agent" ? "Agent" : firstTime ? "How it works" : "Run history"} className="board rise-in flex min-w-0 flex-col p-2 lg:h-full lg:min-h-0" style={stagger(1)}>
          <div role="tablist" aria-label="Side panel" className={cn("segmented mb-2 grid shrink-0 grid-cols-2", agentHome && "hidden")}>
            <button type="button" role="tab" aria-selected={sideView === "history"} onClick={() => setSide("history")} className="flex h-8 items-center justify-center gap-1.5 rounded-[10px] text-[13px] font-semibold outline-none focus-visible:ring-2 focus-visible:ring-ring">
              {firstTime ? "How it works" : "Runs"}
            </button>
            <button type="button" role="tab" aria-selected={sideView === "agent"} onClick={() => setSide("agent")} className="flex h-8 items-center justify-center gap-1.5 rounded-[10px] text-[13px] font-semibold outline-none focus-visible:ring-2 focus-visible:ring-ring">
              <span className={cn("size-[7px] rounded-full", working ? "blink-dot bg-success" : "bg-stone/50")} /> Agent
            </button>
          </div>
          {sideView === "agent" ? (
            <div className="flex min-h-[320px] flex-1 flex-col lg:min-h-0">
              <AgentPanel />
            </div>
          ) : firstTime ? (
            <div className="flex flex-col gap-5 p-3.5 sm:p-4">
              <div>
                <h2 className="text-[17px] leading-none font-bold">How it works</h2>
                <p className="mt-2 text-[13px] text-muted-foreground">
                  No app to try? <code className="font-mono text-[12px]">bun run shop</code> starts a demo shop on port 4319.
                </p>
              </div>
              <HowItWorks />
            </div>
          ) : (
            <>
              <div className="flex shrink-0 items-baseline justify-between gap-3 px-2.5 pt-2.5 pb-2 sm:px-3 sm:pt-3 sm:pb-2.5">
                <h2 className="text-[17px] leading-none font-bold">Run history</h2>
                <span className="text-[12.5px] text-muted-foreground tabular-nums">
                  {runs.length} run{runs.length === 1 ? "" : "s"}
                </span>
              </div>
              <div className="min-h-0 flex-1 p-1 lg:overflow-y-auto">
                <div className="flex flex-col gap-2">
                  {groups.map(([app, list]) => {
                    const open = expanded[app];
                    const shown = open ? list : list.slice(0, 3);
                    return (
                      <div key={app} className="rounded-[14px] bg-paper p-1.5">
                        <div className="flex items-center gap-2 px-2 pt-1 pb-1">
                          <span className="min-w-0 flex-1 truncate font-mono text-[12.5px] font-medium" title={app}>
                            {app}
                          </span>
                          <button
                            type="button"
                            className={quiet}
                            onClick={() => {
                              setUrl(list[0]!.url);
                              setCheck({ state: "idle" });
                              setManual(true);
                              setTimeout(() => document.getElementById("url")?.focus(), 0);
                            }}
                          >
                            Test again
                          </button>
                        </div>
                        <ul className="flex flex-col">
                          {shown.map((r) => (
                            <li key={r.runId}>
                              <button
                                onClick={() => onOpenRun(r.runId)}
                                className="group grid w-full grid-cols-[8px_minmax(0,1fr)_auto] items-center gap-x-2.5 rounded-[10px] px-2 py-1.5 text-left text-[12.5px] outline-none transition-colors hover:bg-card focus-visible:ring-2 focus-visible:ring-ring"
                              >
                                <span
                                  aria-hidden
                                  className={cn(
                                    "size-2 rounded-full",
                                    r.status === "running"
                                      ? "blink-dot bg-success"
                                      : r.status === "completed"
                                        ? "bg-primer"
                                        : r.status === "failed"
                                          ? "bg-destructive"
                                          : "bg-stone/50",
                                  )}
                                />
                                <span className="truncate text-muted-foreground tabular-nums">
                                  <span className="text-foreground capitalize">{r.status}</span> · {timeAgo(r.startedAt)}
                                </span>
                                <span className={cn("text-[12px] font-bold tabular-nums", r.findings ? "text-destructive" : "text-muted-foreground")}>
                                  {r.findings} finding{r.findings === 1 ? "" : "s"}
                                </span>
                              </button>
                            </li>
                          ))}
                        </ul>
                        {list.length > 3 && (
                          <button
                            type="button"
                            aria-expanded={open}
                            onClick={() => setExpanded((e) => ({ ...e, [app]: !open }))}
                            className={cn(quiet, "w-full px-2 text-left")}
                          >
                            {open ? "Show fewer" : `Show all ${list.length}`}
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            </>
          )}
        </section>
      </div>
    </main>
  );
}
