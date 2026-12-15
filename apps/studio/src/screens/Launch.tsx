import { useEffect, useState } from "react";
import { ArrowRight, CheckCircle2, Clock, Loader2, Play, ShieldAlert, Sparkles, XCircle } from "lucide-react";
import { toast } from "sonner";
import { api } from "@/api";
import type { RunSummary } from "@/types";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Separator } from "@/components/ui/separator";
import { cn } from "@/lib/utils";

const MODES = [
  { id: "explore", label: "Explore", hint: "Map screens and act on controls" },
  { id: "chaos", label: "Chaos", hint: "Hostile input, double submits, odd viewports" },
  { id: "soak", label: "Soak", hint: "Repeat loops and watch for drift" },
] as const;

function timeAgo(ms: number): string {
  const s = Math.max(0, Math.round((Date.now() - ms) / 1000));
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.round(s / 60)}m ago`;
  if (s < 86400) return `${Math.round(s / 3600)}h ago`;
  return `${Math.round(s / 86400)}d ago`;
}

function StatusIcon({ status }: { status: RunSummary["status"] }) {
  if (status === "running") return <Loader2 className="size-4 animate-spin text-blue-600" />;
  if (status === "completed") return <CheckCircle2 className="size-4 text-emerald-600" />;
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

  const toggleMode = (m: string) => setModes((cur) => (cur.includes(m) ? cur.filter((x) => x !== m) : [...cur, m]));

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
    <main className="mx-auto grid w-full max-w-[1600px] flex-1 gap-8 px-4 py-10 sm:px-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,460px)] lg:py-16">
      <section className="mx-auto w-full max-w-2xl">
        <Badge variant="secondary" className="mb-4 gap-1.5">
          <Sparkles className="size-3" /> Exploratory testing, verified
        </Badge>
        <h1 className="text-4xl font-semibold tracking-tight text-balance sm:text-5xl">
          Release a gremlin into your app.
          <span className="block text-muted-foreground">Come back to a verified list of what it broke.</span>
        </h1>
        <p className="mt-4 max-w-xl text-base text-muted-foreground">
          Gremlin explores the screens, presses the controls, fills the forms with good and terrible input, and re-checks every
          finding in a clean browser before it reaches you.
        </p>

        <Card className="mt-8 shadow-sm">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void release();
            }}
          >
            <CardHeader>
              <CardTitle>New run</CardTitle>
              <CardDescription>Point it at an app you own or are allowed to test.</CardDescription>
            </CardHeader>
            <CardContent className="grid gap-5">
              <div className="grid gap-2">
                <Label htmlFor="url">App URL</Label>
                <Input id="url" type="url" value={url} onChange={(e) => setUrl(e.target.value)} required placeholder="http://localhost:3000" className="font-mono text-sm" />
              </div>

              <div className="grid gap-2">
                <Label>Modes</Label>
                <div className="flex flex-wrap gap-2">
                  {MODES.map((m) => {
                    const active = modes.includes(m.id);
                    return (
                      <button
                        key={m.id}
                        type="button"
                        aria-pressed={active}
                        title={m.hint}
                        onClick={() => toggleMode(m.id)}
                        className={cn(
                          "inline-flex items-center gap-2 rounded-md border px-3 py-1.5 text-sm font-medium transition-colors",
                          active ? "border-primary bg-primary text-primary-foreground shadow-xs" : "bg-background text-muted-foreground hover:bg-accent hover:text-foreground",
                        )}
                      >
                        {active && <CheckCircle2 className="size-3.5" />}
                        {m.label}
                      </button>
                    );
                  })}
                </div>
                <p className="text-xs text-muted-foreground">Explore maps screens and acts on controls. Chaos and soak add hostile variations and repetition.</p>
              </div>

              <Separator />

              <div className="grid gap-4 sm:grid-cols-3">
                <div className="grid gap-2">
                  <Label htmlFor="steps">Step budget</Label>
                  <Input id="steps" type="number" min={1} max={2000} value={steps} onChange={(e) => setSteps(Number(e.target.value))} className="tabular-nums" />
                </div>
                <div className="grid gap-2">
                  <Label htmlFor="minutes">Time (minutes)</Label>
                  <Input id="minutes" type="number" min={1} max={60} value={minutes} onChange={(e) => setMinutes(Number(e.target.value))} className="tabular-nums" />
                </div>
                <div className="grid gap-2">
                  <Label htmlFor="calls">Model calls</Label>
                  <Input id="calls" type="number" min={0} max={1000} value={modelCalls} onChange={(e) => setModelCalls(Number(e.target.value))} className="tabular-nums" />
                </div>
              </div>

              <div className="grid gap-2">
                <Label htmlFor="auth">
                  Saved session file <span className="font-normal text-muted-foreground">(optional)</span>
                </Label>
                <Input id="auth" value={auth} onChange={(e) => setAuth(e.target.value)} placeholder="storage-state.json" className="font-mono text-sm" />
              </div>

              {error && (
                <div role="alert" className="flex items-start gap-2 rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive">
                  <XCircle className="mt-0.5 size-4 shrink-0" />
                  {error}
                </div>
              )}
            </CardContent>
            <CardFooter className="flex-col items-stretch gap-3 border-t pt-4 sm:flex-row sm:items-center">
              <Button type="submit" size="lg" disabled={busy} className="h-11 flex-1 text-base font-semibold">
                {busy ? <Loader2 className="animate-spin" /> : <Play className="fill-current" />}
                {busy ? "Releasing…" : "Release gremlin"}
              </Button>
              <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
                <ShieldAlert className="size-3.5" /> Destructive controls (delete, pay, place order) are skipped.
              </span>
            </CardFooter>
          </form>
        </Card>
      </section>

      <aside className="mx-auto w-full max-w-2xl lg:mx-0">
        <Card className="shadow-sm">
          <CardHeader>
            <CardTitle>Recent runs</CardTitle>
            <CardDescription>{runs.length ? `${runs.length} run${runs.length === 1 ? "" : "s"} on this machine` : "Nothing yet"}</CardDescription>
          </CardHeader>
          <CardContent className="p-0">
            {runs.length === 0 ? (
              <p className="px-6 pb-6 text-sm text-muted-foreground">Enter the URL of an app you own to start a run.</p>
            ) : (
              <ul className="divide-y">
                {runs.slice(0, 14).map((r) => (
                  <li key={r.runId}>
                    <button
                      onClick={() => onOpenRun(r.runId)}
                      className="group flex w-full items-center gap-3 px-6 py-3 text-left transition-colors hover:bg-muted/60"
                    >
                      <StatusIcon status={r.status} />
                      <div className="min-w-0 flex-1">
                        <div className="truncate font-mono text-[13px]">{r.url || "(no url recorded)"}</div>
                        <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
                          <span className="capitalize">{r.status}</span>
                          <span>·</span>
                          <span className="tabular-nums">{r.steps} steps</span>
                          <span>·</span>
                          <span className="tabular-nums">{r.findings} findings</span>
                          <span>·</span>
                          <span>{timeAgo(r.startedAt)}</span>
                        </div>
                      </div>
                      <ArrowRight className="size-4 shrink-0 text-muted-foreground opacity-0 transition-all group-hover:translate-x-0.5 group-hover:opacity-100" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      </aside>
    </main>
  );
}
