import { useEffect, useState, type CSSProperties } from "react";
import { ArrowUpRight, Clock, Compass, Globe, Loader2, Route, ScrollText, ShieldAlert, TimerReset, XCircle, Zap } from "lucide-react";
import { toast } from "sonner";
import { api } from "@/api";
import type { RunSummary } from "@/types";
import { Button } from "@/components/ui/button";
import { Card, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ScrollArea } from "@/components/ui/scroll-area";
import { GremlinMark } from "@/components/GremlinMark";
import { cn } from "@/lib/utils";

/** Stagger index for the rise-in entrance cascade. */
const stagger = (i: number) => ({ "--i": i }) as CSSProperties;

const MODES = [
  { id: "explore", label: "Explore", hint: "map & act", Icon: Compass },
  { id: "mission", label: "Mission", hint: "real journeys", Icon: Route },
  { id: "chaos", label: "Chaos", hint: "hostile input", Icon: Zap },
  { id: "soak", label: "Soak", hint: "repeat & drift", Icon: TimerReset },
] as const;

function timeAgo(ms: number): string {
  const s = Math.max(0, Math.round((Date.now() - ms) / 1000));
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.round(s / 60)}m ago`;
  if (s < 86400) return `${Math.round(s / 3600)}h ago`;
  return `${Math.round(s / 86400)}d ago`;
}

function StatusIcon({ status }: { status: RunSummary["status"] }) {
  if (status === "running") return <Loader2 className="size-4 animate-spin text-blueprint" />;
  if (status === "completed") return <span aria-hidden className="size-2 rounded-full bg-success" />;
  if (status === "failed") return <XCircle className="size-4 text-destructive" />;
  return <Clock className="size-4 text-muted-foreground" />;
}

function statusTileClass(status: RunSummary["status"]): string {
  if (status === "running") return "border-blueprint/40 bg-blueprint/10";
  if (status === "completed") return "border-success/40 bg-success/10";
  if (status === "failed") return "border-destructive/40 bg-destructive/10";
  return "border-foreground/15 bg-background/70";
}

/** A budget readout: annotation label above a bare mono number inside a bordered tile. */
function Gauge({
  id,
  label,
  min,
  max,
  value,
  onChange,
}: {
  id: string;
  label: string;
  min: number;
  max: number;
  value: number;
  onChange: (n: number) => void;
}) {
  return (
    <label
      htmlFor={id}
      className="flex cursor-text flex-col gap-0.5 rounded-xl border-2 border-foreground/15 bg-background/60 px-3 py-2 transition-colors duration-300 ease-[cubic-bezier(0.16,1,0.3,1)] focus-within:border-foreground/60 hover:border-foreground/30"
    >
      <span className="annotation text-[10px] tracking-[0.12em]">{label}</span>
      <Input
        id={id}
        type="number"
        min={min}
        max={max}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className="h-7 rounded-none border-0 bg-transparent p-0 font-mono text-[17px] font-bold tabular-nums shadow-none focus-visible:ring-0 dark:bg-transparent"
      />
    </label>
  );
}

export function Launch({ onStarted, onOpenRun }: { onStarted: (run: RunSummary) => void; onOpenRun: (runId: string) => void }) {
  const [url, setUrl] = useState("http://127.0.0.1:4319/");
  const [modes, setModes] = useState<string[]>(["explore"]);
  const [steps, setSteps] = useState(250);
  const [minutes, setMinutes] = useState(5);
  const [modelCalls, setModelCalls] = useState(150);
  const [auth, setAuth] = useState("");
  const [runs, setRuns] = useState<RunSummary[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api.runs().then(setRuns).catch(() => {});
  }, []);

  const toggleMode = (m: string) =>
    setModes((cur) => {
      if (!cur.includes(m)) return [...cur, m];
      // At least one mode stays on: an empty mode list would explore nothing.
      return cur.length === 1 ? cur : cur.filter((x) => x !== m);
    });

  const release = async () => {
    setBusy(true);
    setError(null);
    try {
      const run = await api.startRun({ url, modes, steps, time: minutes, modelCalls, auth });
      toast.success("Gremlin released", { description: `Run ${run.runId.slice(0, 16)}… is exploring ${url}` });
      onStarted(run);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      setError(message);
      toast.error("Could not start the run", { description: message });
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="launch-main mx-auto flex w-full max-w-[1400px] flex-1 flex-col px-4 py-4 sm:px-6 xl:py-5">
      <div className="grid flex-1 items-start gap-6 lg:grid-cols-[minmax(0,1.06fr)_minmax(0,0.94fr)] xl:gap-9">
        {/* Hero + launch form */}
        <section className="launch-hero min-w-0">
          <div className="launch-badge-row rise-in mb-2.5 flex flex-wrap items-center gap-2" style={stagger(0)}>
            <span className="chip border-foreground/20 text-foreground">
              <span aria-hidden className="size-1.5 rounded-full bg-primer ring-1 ring-ink" />
              exploratory testing, verified
            </span>
            <span className="annotation hidden sm:inline">fig. 01 — release</span>
          </div>

          <h1 className="rise-in font-display text-[42px] leading-[0.95] font-semibold tracking-tight text-balance sm:text-[48px] xl:text-[54px]" style={stagger(1)}>
            Release a{" "}
            <span className="relative isolate inline-block">
              <span aria-hidden className="absolute inset-x-[-0.06em] bottom-[0.08em] -z-10 h-[0.32em] -rotate-1 rounded-sm bg-primer" />
              <span className="text-ink">gremlin</span>
            </span>{" "}
            into your app.
            <span className="block text-muted-foreground">Come back to a verified list of what it broke.</span>
          </h1>

          <p className="launch-lede rise-in mt-2.5 max-w-[64ch] text-[14px] leading-relaxed text-muted-foreground" style={stagger(2)}>
            Gremlin explores screens, presses controls, fills forms with good and terrible input, and re-checks every finding before you see it.
          </p>

          <div className="launch-ticks rise-in mt-2.5 flex flex-wrap items-center gap-x-4 gap-y-1 font-mono text-[10.5px] tracking-[0.12em] text-muted-foreground uppercase" style={stagger(3)}>
            {["maps screens", "presses controls", "verifies repros"].map((t) => (
              <span key={t} className="inline-flex items-center gap-1.5">
                <span aria-hidden className="size-1.5 rounded-[2px] bg-primer ring-1 ring-ink/70" />
                {t}
              </span>
            ))}
          </div>

          <Card className="launch-card rise-in mt-4 gap-0 overflow-hidden rounded-2xl border-2 border-foreground bg-card py-0 shadow-[6px_6px_0_0_var(--hard-shadow)]" style={stagger(4)}>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void release();
              }}
            >
              <div className="launch-card-head flex items-center justify-between gap-3 border-b border-dashed border-foreground/15 px-5 pt-3.5 pb-2.5">
                <div>
                  <CardTitle className="font-display text-2xl leading-none font-semibold">New run</CardTitle>
                  <p className="mt-1 text-xs text-muted-foreground">Point it at an app you own or are allowed to test.</p>
                </div>
                <span className="panel-tab hidden sm:inline-flex">release order</span>
              </div>

              <div className="launch-card-body grid gap-3.5 px-5 py-4">
                <div className="grid gap-1.5">
                  <Label htmlFor="url" className="annotation">
                    app url
                  </Label>
                  <div className="relative">
                    <span
                      aria-hidden
                      className="pointer-events-none absolute inset-y-0 left-0 flex w-10 items-center justify-center rounded-l-[10px] border-r-2 border-foreground/15 text-muted-foreground"
                    >
                      <Globe className="size-4" />
                    </span>
                    <Input
                      id="url"
                      type="url"
                      value={url}
                      onChange={(e) => setUrl(e.target.value)}
                      required
                      placeholder="http://localhost:3000"
                      className="h-11 rounded-xl border-2 border-foreground/20 bg-background/70 pr-3 pl-12 font-mono text-[13px] shadow-none transition-colors duration-300 focus-visible:border-foreground/60 dark:bg-background/70"
                    />
                  </div>
                </div>

                <div className="grid gap-1.5">
                  <Label className="annotation">modes</Label>
                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                    {MODES.map((m) => {
                      const active = modes.includes(m.id);
                      return (
                        <button
                          key={m.id}
                          type="button"
                          aria-pressed={active}
                          title={active && modes.length === 1 ? "At least one mode stays on" : m.hint}
                          onClick={() => toggleMode(m.id)}
                          className={cn(
                            "group relative flex min-w-0 translate-y-0 flex-col gap-1.5 rounded-xl border-2 px-3 py-2.5 text-left transition-all duration-300 ease-[cubic-bezier(0.16,1,0.3,1)] outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 active:translate-y-px",
                            active
                              ? "translate-y-px border-foreground bg-primer text-ink shadow-none"
                              : "border-foreground/15 bg-background/50 text-muted-foreground shadow-[2px_2px_0_0_color-mix(in_oklab,var(--hard-shadow)_16%,transparent)] hover:-translate-y-px hover:border-foreground/40 hover:bg-card hover:text-foreground hover:shadow-[3px_3px_0_0_color-mix(in_oklab,var(--hard-shadow)_16%,transparent)]",
                          )}
                        >
                          <span className="flex w-full items-center gap-2">
                            <m.Icon className={cn("size-4 shrink-0", active ? "text-ink" : "text-muted-foreground group-hover:text-foreground")} />
                            <span className="truncate text-[13px] leading-none font-bold">{m.label}</span>
                            <span
                              aria-hidden
                              className={cn(
                                "ml-auto size-2 shrink-0 rounded-full border-2 transition-colors duration-300",
                                active ? "border-ink bg-ink" : "border-foreground/30 bg-transparent",
                              )}
                            />
                          </span>
                          <span className={cn("truncate font-mono text-[10px] leading-tight", active ? "text-ink/70" : "text-muted-foreground")}>
                            {m.hint}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2 sm:grid-cols-[1fr_1fr_1fr_1.5fr]">
                  <Gauge id="steps" label="steps" min={1} max={2000} value={steps} onChange={setSteps} />
                  <Gauge id="minutes" label="minutes" min={1} max={60} value={minutes} onChange={setMinutes} />
                  <Gauge id="calls" label="model calls" min={0} max={1000} value={modelCalls} onChange={setModelCalls} />
                  <label
                    htmlFor="auth"
                    className="col-span-2 flex cursor-text flex-col gap-0.5 rounded-xl border-2 border-foreground/15 bg-background/60 px-3 py-2 transition-colors duration-300 ease-[cubic-bezier(0.16,1,0.3,1)] focus-within:border-foreground/60 hover:border-foreground/30 sm:col-span-1"
                  >
                    <span className="annotation text-[10px] tracking-[0.12em] whitespace-nowrap">
                      session <span className="normal-case tracking-normal opacity-70">(optional)</span>
                    </span>
                    <Input
                      id="auth"
                      value={auth}
                      onChange={(e) => setAuth(e.target.value)}
                      placeholder="storage-state.json"
                      className="h-7 rounded-none border-0 bg-transparent p-0 font-mono text-[11px] shadow-none focus-visible:ring-0 dark:bg-transparent"
                    />
                  </label>
                </div>

                {error && (
                  <div role="alert" className="flex items-start gap-2 rounded-xl border-2 border-destructive/40 bg-destructive/[0.06] px-3 py-2 text-sm text-destructive">
                    <XCircle className="mt-0.5 size-4 shrink-0" />
                    {error}
                  </div>
                )}
              </div>

              <div className="launch-card-foot flex flex-col items-stretch gap-2.5 border-t-2 border-dashed border-foreground/15 bg-muted/50 px-5 py-3.5 sm:flex-row sm:items-center sm:gap-3">
                <Button
                  type="submit"
                  size="lg"
                  disabled={busy}
                  className="group h-12 w-full rounded-full border-2 border-foreground bg-primer pr-1.5 pl-4 text-ink shadow-[4px_4px_0_0_var(--hard-shadow)] transition-all duration-300 ease-[cubic-bezier(0.16,1,0.3,1)] hover:-translate-x-px hover:-translate-y-px hover:bg-primer hover:shadow-[5px_5px_0_0_var(--hard-shadow)] active:translate-x-0.5 active:translate-y-0.5 active:shadow-none disabled:opacity-70 sm:w-auto"
                >
                  {busy ? (
                    <Loader2 className="size-4 animate-spin" />
                  ) : (
                    <GremlinMarkInline />
                  )}
                  <span className="font-display text-[19px] leading-none font-semibold tracking-wide">{busy ? "Releasing…" : "Release gremlin"}</span>
                  <span
                    aria-hidden
                    className="ml-1 flex size-8 shrink-0 items-center justify-center rounded-full bg-ink text-primer transition-transform duration-300 ease-[cubic-bezier(0.16,1,0.3,1)] group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:scale-105"
                  >
                    <ArrowUpRight className="size-4" />
                  </span>
                </Button>
                <div className="flex min-w-0 flex-1 items-start gap-1.5 text-[11.5px] leading-snug text-muted-foreground">
                  <ShieldAlert className="mt-0.5 size-3.5 shrink-0" />
                  <span>
                    Destructive controls (delete, pay, place order) stay off unless <code className="font-mono text-[10.5px] whitespace-nowrap">--allow-destructive</code>{" "}
                    is passed.
                  </span>
                </div>
              </div>
            </form>
          </Card>
        </section>

        {/* Recent runs */}
        <aside className="rise-in min-w-0 lg:sticky lg:top-[76px]" style={stagger(2)}>
          <Card className="max-h-[460px] gap-0 overflow-hidden rounded-2xl border-2 border-foreground/15 bg-card py-0 shadow-none lg:max-h-[calc(100svh_-_121px)] xl:max-h-[calc(100svh_-_133px)]">
            <div className="flex items-center justify-between gap-3 border-b border-dashed border-foreground/15 px-5 py-4">
              <div className="flex items-center gap-2.5">
                <span
                  aria-hidden
                  className="flex size-8 shrink-0 -rotate-2 items-center justify-center rounded-lg border-2 border-foreground bg-primer text-ink shadow-[2px_2px_0_0_var(--hard-shadow)]"
                >
                  <ScrollText className="size-4" />
                </span>
                <div>
                  <CardTitle className="font-display text-2xl leading-none font-semibold">Recent runs</CardTitle>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {runs.length ? `${runs.length} run${runs.length === 1 ? "" : "s"} on this machine` : "Nothing yet"}
                  </p>
                </div>
              </div>
              <span className="chip hidden sm:inline-flex">logbook</span>
            </div>

            {runs.length === 0 ? (
              <div className="px-5 py-6">
                <div className="flex flex-col items-center gap-3 rounded-xl border-2 border-dashed border-foreground/15 px-6 py-8 text-center">
                  <GremlinMark mood="sleep" className="mark-shadow size-14 -rotate-3" />
                  <p className="max-w-[34ch] text-sm text-muted-foreground">Enter the URL of an app you own to wake the gremlin and start a run.</p>
                </div>
              </div>
            ) : (
              <ScrollArea className="min-h-0 flex-1">
                <ul className="divide-y divide-dashed divide-foreground/12">
                  {runs.slice(0, 14).map((r) => (
                    <li key={r.runId}>
                      <button
                        onClick={() => onOpenRun(r.runId)}
                        className="group relative flex w-full items-center gap-3 px-5 py-2.5 text-left transition-colors duration-300 outline-none hover:bg-primer/15 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
                      >
                        <span
                          aria-hidden
                          className="absolute inset-y-0 left-0 w-1 bg-primer opacity-0 transition-opacity duration-300 group-hover:opacity-100"
                        />
                        <span
                          className={cn(
                            "flex size-9 shrink-0 items-center justify-center rounded-lg border transition-transform duration-300 ease-[cubic-bezier(0.16,1,0.3,1)] group-hover:-rotate-3 group-hover:scale-105",
                            statusTileClass(r.status),
                          )}
                        >
                          <StatusIcon status={r.status} />
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate font-mono text-[12.5px] text-foreground">{r.url || "(no url recorded)"}</span>
                          <span className="mt-1 flex flex-wrap items-center gap-x-1.5 text-[11.5px] text-muted-foreground">
                            <span className="capitalize">{r.status}</span>
                            <span aria-hidden>·</span>
                            <span className="tabular-nums">{r.steps} steps</span>
                            <span aria-hidden>·</span>
                            {r.findings > 0 ? (
                              <span className="inline-flex items-center gap-1 font-medium text-destructive">
                                <span className="size-1.5 rounded-full bg-destructive" />
                                <span className="tabular-nums">
                                  {r.findings} finding{r.findings === 1 ? "" : "s"}
                                </span>
                              </span>
                            ) : (
                              <span className="tabular-nums">0 findings</span>
                            )}
                            <span aria-hidden>·</span>
                            <span>{timeAgo(r.startedAt)}</span>
                          </span>
                        </span>
                        <ArrowUpRight className="size-4 shrink-0 text-muted-foreground transition-all duration-300 ease-[cubic-bezier(0.16,1,0.3,1)] group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-foreground" />
                      </button>
                    </li>
                  ))}
                </ul>
              </ScrollArea>
            )}
          </Card>
        </aside>
      </div>

      <footer className="launch-footer mt-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-1 font-mono text-[10.5px] tracking-[0.12em] text-muted-foreground uppercase xl:mt-4">
        <span>runs stay on this machine · .gremlin/</span>
        <span>gremlins: aviation folklore since the 1920s</span>
      </footer>
    </main>
  );
}

/** Small inverse gremlin sticker for the submit button. */
function GremlinMarkInline() {
  return <GremlinMark variant="inverse" className="size-6 -rotate-3 transition-transform duration-300 ease-[cubic-bezier(0.16,1,0.3,1)] group-hover:rotate-6" />;
}
