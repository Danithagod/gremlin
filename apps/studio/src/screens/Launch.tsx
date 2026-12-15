import { useEffect, useState } from "react";
import { ArrowUpRight, CheckCircle2, Clock, Compass, Globe, Loader2, ShieldAlert, TimerReset, XCircle, Zap } from "lucide-react";
import { toast } from "sonner";
import { api } from "@/api";
import type { RunSummary } from "@/types";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ScrollArea } from "@/components/ui/scroll-area";
import { GremlinMark } from "@/components/GremlinMark";
import { cn } from "@/lib/utils";

const MODES = [
  { id: "explore", label: "Explore", hint: "map & act", Icon: Compass },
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
  if (status === "completed") return <CheckCircle2 className="size-4 text-success" />;
  if (status === "failed") return <XCircle className="size-4 text-destructive" />;
  return <Clock className="size-4 text-muted-foreground" />;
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
          <div className="launch-badge-row mb-2.5 flex flex-wrap items-center gap-2">
            <Badge
              variant="outline"
              className="gap-1.5 rounded-full border-foreground/20 bg-card px-2.5 py-1 font-mono text-[10.5px] font-normal tracking-wide text-foreground"
            >
              <span className="size-1.5 rounded-full bg-primer ring-1 ring-ink" />
              exploratory testing, verified
            </Badge>
            <span className="annotation hidden sm:inline">fig. 01 — release</span>
          </div>

          <h1 className="font-display text-[42px] leading-[0.95] font-semibold tracking-tight text-balance sm:text-[48px] xl:text-[54px]">
            Release a{" "}
            <span className="relative isolate inline-block">
              <span aria-hidden className="absolute inset-x-[-0.06em] bottom-[0.08em] -z-10 h-[0.32em] -rotate-1 rounded-sm bg-primer" />
              <span className="text-ink">gremlin</span>
            </span>{" "}
            into your app.
            <span className="block text-muted-foreground">Come back to a verified list of what it broke.</span>
          </h1>

          <p className="launch-lede mt-2.5 max-w-[64ch] text-[14px] leading-relaxed text-muted-foreground">
            Gremlin explores screens, presses controls, fills forms with good and terrible input, and re-checks every finding before you see it.
          </p>

          <div className="launch-ticks mt-2.5 flex flex-wrap items-center gap-x-4 gap-y-1 font-mono text-[10.5px] tracking-[0.12em] text-muted-foreground uppercase">
            {["maps screens", "presses controls", "verifies repros"].map((t) => (
              <span key={t} className="inline-flex items-center gap-1.5">
                <span className="size-1.5 rounded-[2px] bg-primer ring-1 ring-ink/70" />
                {t}
              </span>
            ))}
          </div>

          <Card className="launch-card mt-4 gap-0 overflow-hidden rounded-2xl border-2 border-foreground bg-card py-0 shadow-[6px_6px_0_0_var(--hard-shadow)]">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void release();
              }}
            >
              <div className="launch-card-head flex items-center justify-between gap-3 px-5 pt-3.5 pb-2.5">
                <div>
                  <CardTitle className="font-display text-2xl leading-none font-semibold">New run</CardTitle>
                  <p className="mt-1 text-xs text-muted-foreground">Point it at an app you own or are allowed to test.</p>
                </div>
                <span className="annotation hidden sm:inline">fill in · release</span>
              </div>

              <div className="launch-card-body grid gap-3.5 px-5 pb-4">
                <div className="grid gap-1.5">
                  <Label htmlFor="url" className="annotation">
                    app url
                  </Label>
                  <div className="relative">
                    <Globe className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
                    <Input
                      id="url"
                      type="url"
                      value={url}
                      onChange={(e) => setUrl(e.target.value)}
                      required
                      placeholder="http://localhost:3000"
                      className="h-10 rounded-xl border-foreground/20 bg-background/60 pl-9 font-mono text-[13px] shadow-none focus-visible:border-foreground/50"
                    />
                  </div>
                </div>

                <div className="grid gap-1.5">
                  <Label className="annotation">modes</Label>
                  <div className="grid grid-cols-3 gap-2">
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
                            "group relative flex min-w-0 items-center gap-2 rounded-xl border-2 px-2 py-2 text-left transition-all outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 sm:px-2.5",
                            active
                              ? "border-foreground bg-primer text-ink shadow-[2px_2px_0_0_var(--hard-shadow)]"
                              : "border-foreground/15 bg-background/50 text-muted-foreground hover:border-foreground/40 hover:bg-card hover:text-foreground",
                          )}
                        >
                          <m.Icon className={cn("hidden size-4 shrink-0 sm:block", active ? "text-ink" : "text-muted-foreground group-hover:text-foreground")} />
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-[13px] leading-tight font-bold">{m.label}</span>
                            <span className={cn("hidden truncate font-mono text-[10px] leading-tight sm:block", active ? "text-ink/70" : "text-muted-foreground")}>
                              {m.hint}
                            </span>
                          </span>
                          {active && <CheckCircle2 className="absolute top-1.5 right-1.5 hidden size-3 text-ink sm:block" />}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-[1fr_1fr_1fr_1.55fr]">
                  <div className="grid gap-1.5">
                    <Label htmlFor="steps" className="annotation text-[10px] tracking-[0.1em] whitespace-nowrap">
                      steps
                    </Label>
                    <Input
                      id="steps"
                      type="number"
                      min={1}
                      max={2000}
                      value={steps}
                      onChange={(e) => setSteps(Number(e.target.value))}
                      className="h-9 rounded-lg border-foreground/20 bg-background/60 px-2.5 font-mono text-[13px] tabular-nums shadow-none focus-visible:border-foreground/50"
                    />
                  </div>
                  <div className="grid gap-1.5">
                    <Label htmlFor="minutes" className="annotation text-[10px] tracking-[0.1em] whitespace-nowrap">
                      minutes
                    </Label>
                    <Input
                      id="minutes"
                      type="number"
                      min={1}
                      max={60}
                      value={minutes}
                      onChange={(e) => setMinutes(Number(e.target.value))}
                      className="h-9 rounded-lg border-foreground/20 bg-background/60 px-2.5 font-mono text-[13px] tabular-nums shadow-none focus-visible:border-foreground/50"
                    />
                  </div>
                  <div className="grid gap-1.5">
                    <Label htmlFor="calls" className="annotation text-[10px] tracking-[0.1em] whitespace-nowrap">
                      model calls
                    </Label>
                    <Input
                      id="calls"
                      type="number"
                      min={0}
                      max={1000}
                      value={modelCalls}
                      onChange={(e) => setModelCalls(Number(e.target.value))}
                      className="h-9 rounded-lg border-foreground/20 bg-background/60 px-2.5 font-mono text-[13px] tabular-nums shadow-none focus-visible:border-foreground/50"
                    />
                  </div>
                  <div className="col-span-2 grid gap-1.5 sm:col-span-1">
                    <Label htmlFor="auth" className="annotation text-[10px] tracking-[0.1em] whitespace-nowrap">
                      session <span className="normal-case tracking-normal opacity-70">(optional)</span>
                    </Label>
                    <Input
                      id="auth"
                      value={auth}
                      onChange={(e) => setAuth(e.target.value)}
                      placeholder="storage-state.json"
                      className="h-9 rounded-lg border-foreground/20 bg-background/60 px-2.5 font-mono text-[11px] shadow-none focus-visible:border-foreground/50"
                    />
                  </div>
                </div>

                {error && (
                  <div role="alert" className="flex items-start gap-2 rounded-xl border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive">
                    <XCircle className="mt-0.5 size-4 shrink-0" />
                    {error}
                  </div>
                )}
              </div>

              <div className="launch-card-foot flex flex-col items-stretch gap-2.5 border-t border-dashed bg-muted/50 px-5 py-3.5 sm:flex-row sm:items-center sm:gap-3">
                <Button
                  type="submit"
                  size="lg"
                  disabled={busy}
                  className="group h-11 w-full rounded-xl border-2 border-foreground bg-primer px-5 text-ink shadow-[4px_4px_0_0_var(--hard-shadow)] transition-all hover:-translate-x-px hover:-translate-y-px hover:bg-primer hover:shadow-[5px_5px_0_0_var(--hard-shadow)] active:translate-x-0.5 active:translate-y-0.5 active:shadow-none disabled:opacity-70 sm:w-auto"
                >
                  {busy ? (
                    <Loader2 className="size-4 animate-spin" />
                  ) : (
                    <GremlinMark variant="inverse" className="size-6 -rotate-3 transition-transform duration-200 group-hover:rotate-6" />
                  )}
                  <span className="font-display text-[19px] leading-none font-semibold tracking-wide">{busy ? "Releasing…" : "Release gremlin"}</span>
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
        <aside className="min-w-0 lg:sticky lg:top-[76px]">
          <Card className="max-h-[460px] gap-0 overflow-hidden rounded-2xl border-foreground/15 bg-card py-0 shadow-none lg:max-h-[calc(100svh_-_121px)] xl:max-h-[calc(100svh_-_133px)]">
            <div className="flex items-center justify-between gap-3 border-b px-5 py-4">
              <div>
                <CardTitle className="font-display text-2xl leading-none font-semibold">Recent runs</CardTitle>
                <p className="mt-1 text-xs text-muted-foreground">
                  {runs.length ? `${runs.length} run${runs.length === 1 ? "" : "s"} on this machine` : "Nothing yet"}
                </p>
              </div>
              <span className="annotation hidden rounded-full border border-foreground/15 bg-background/60 px-2.5 py-1 sm:inline">logbook</span>
            </div>

            {runs.length === 0 ? (
              <div className="flex flex-col items-center gap-3 px-6 py-10 text-center">
                <GremlinMark mood="sleep" className="mark-shadow size-14 -rotate-3" />
                <p className="max-w-[34ch] text-sm text-muted-foreground">Enter the URL of an app you own to wake the gremlin and start a run.</p>
              </div>
            ) : (
              <ScrollArea className="min-h-0 flex-1">
                <ul className="divide-y divide-dashed">
                  {runs.slice(0, 14).map((r) => (
                    <li key={r.runId}>
                      <button
                        onClick={() => onOpenRun(r.runId)}
                        className="group relative flex w-full items-center gap-3 px-5 py-2.5 text-left transition-colors outline-none hover:bg-primer/20 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
                      >
                        <span
                          aria-hidden
                          className="absolute top-0 bottom-0 left-0 w-1 bg-primer opacity-0 transition-opacity group-hover:opacity-100"
                        />
                        <span className="flex size-8 shrink-0 items-center justify-center rounded-lg border border-foreground/10 bg-background/70">
                          <StatusIcon status={r.status} />
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate font-mono text-[12.5px] text-foreground">{r.url || "(no url recorded)"}</span>
                          <span className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-[11.5px] text-muted-foreground">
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
                        <ArrowUpRight className="size-4 shrink-0 text-muted-foreground opacity-0 transition-all group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:opacity-100" />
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
