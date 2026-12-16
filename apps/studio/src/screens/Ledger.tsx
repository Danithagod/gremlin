import { useEffect, useMemo, useState, type CSSProperties } from "react";
import { ArrowLeft, BookOpen, Database, Gauge, Layers, Percent, Sparkles } from "lucide-react";
import { api } from "@/api";
import type { ModelCallView } from "@/types";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { GremlinMark } from "@/components/GremlinMark";
import { cn } from "@/lib/utils";

/** Stagger index for the rise-in entrance cascade. */
const stagger = (i: number) => ({ "--i": i }) as CSSProperties;

/** Theme-aware segment tones for the model-share bar. */
const MODEL_TONES = ["var(--primer)", "var(--blueprint)", "var(--warning)", "var(--success)", "var(--chart-5)"];

function StatCard({
  icon,
  value,
  label,
  sub,
  accent = false,
}: {
  icon: React.ReactNode;
  value: string;
  label: string;
  sub?: string;
  accent?: boolean;
}) {
  return (
    <div className="rounded-2xl border border-foreground/10 bg-foreground/[0.035] p-1">
      <div className="flex h-full flex-col rounded-[16px] border border-foreground/10 bg-card px-4 py-3.5">
        <div className="flex items-center gap-2">
          <span
            className={cn(
              "flex size-6 shrink-0 items-center justify-center rounded-full border",
              accent ? "border-ink/50 bg-primer text-ink" : "border-foreground/15 bg-foreground text-background",
            )}
          >
            {icon}
          </span>
          <span className="annotation truncate">{label}</span>
        </div>
        <div className="mt-3 truncate font-display text-4xl leading-none font-semibold tabular-nums" title={value}>
          {value}
        </div>
        {sub && (
          <div className="mt-2 truncate font-mono text-[10px] text-muted-foreground" title={sub}>
            {sub}
          </div>
        )}
      </div>
    </div>
  );
}

export function Ledger({ runId, running, missing, onBack, onHome }: { runId: string; running: boolean; missing: boolean; onBack: () => void; onHome: () => void }) {
  const [live, setLive] = useState(running);
  const [calls, setCalls] = useState<ModelCallView[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setLive(running);
    let timer: number | undefined;
    async function refresh() {
      try {
        const entries = await api.ledger(runId);
        if (active) {
          setCalls(entries);
          setError(null);
        }
        if (running && active) {
          const stillLive = (await api.run(runId)).status === "running";
          if (!active) return;
          setLive(stillLive);
          if (stillLive) timer = window.setTimeout(refresh, 2000);
        }
      } catch (err) {
        if (active) setError(err instanceof Error ? err.message : String(err));
      }
    }
    void refresh();
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [runId, running]);

  const stats = useMemo(() => {
    const byModel = new Map<string, number>();
    let cached = 0;
    const speeds: number[] = [];
    for (const c of calls) {
      if (c.cached) {
        cached += 1;
        continue;
      }
      const key = c.servedModel ?? "unknown";
      byModel.set(key, (byModel.get(key) ?? 0) + 1);
      if (c.tokensPerSec != null) speeds.push(c.tokensPerSec);
    }
    speeds.sort((a, b) => a - b);
    const middle = Math.floor(speeds.length / 2);
    const median = speeds.length ? (speeds[middle] + speeds[Math.floor((speeds.length - 1) / 2)]) / 2 : null;
    return { byModel: [...byModel.entries()].sort((a, b) => b[1] - a[1]), cached, median, total: calls.length - cached };
  }, [calls]);

  const top = stats.byModel[0];

  if (missing) {
    return (
      <main className="mx-auto flex w-full max-w-[1200px] flex-1 flex-col px-4 py-6 sm:px-6">
        <div className="flex flex-1 items-center justify-center">
          <Card className="max-w-md items-center gap-4 rounded-2xl border-2 border-foreground bg-card px-6 py-8 text-center shadow-[5px_5px_0_0_var(--hard-shadow)]">
            <GremlinMark mood="sleep" className="mark-shadow-lg size-16 -rotate-3" />
            <div>
              <h1 className="font-display text-3xl leading-none font-semibold">No ledger for this run.</h1>
              <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
                The run isn't on this machine, so there are no model calls to show.
              </p>
            </div>
            <Button onClick={onHome} className="rounded-full px-4">
              <ArrowLeft /> Back to runs
            </Button>
          </Card>
        </div>
      </main>
    );
  }

  return (
    <main className="mx-auto flex w-full max-w-[1200px] flex-1 flex-col gap-6 px-4 py-6 sm:px-6">
      <div className="rise-in" style={stagger(0)}>
        <Button
          variant="outline"
          size="sm"
          onClick={onBack}
          className="h-8 rounded-full border-foreground/15 bg-card px-3 text-muted-foreground shadow-none transition-all duration-300 ease-[cubic-bezier(0.16,1,0.3,1)] hover:-translate-x-px hover:border-foreground/35 hover:text-foreground active:translate-x-0"
        >
          <ArrowLeft /> Back to run
        </Button>
      </div>

      <div className="rise-in flex items-start justify-between gap-6" style={stagger(1)}>
        <div>
          <div className="annotation mb-2 flex items-center gap-1.5">
            <BookOpen className="size-3.5" /> fig. 03 — model ledger
          </div>
          <h1 className="font-display text-4xl leading-[0.95] font-semibold tracking-tight sm:text-5xl">How the gremlin used the model.</h1>
          <p className="mt-2 max-w-[62ch] text-sm leading-relaxed text-muted-foreground">
            Every Brain request for run{" "}
            <span className="rounded-md border border-foreground/15 bg-card px-1.5 py-0.5 font-mono text-[11px] text-foreground">{runId}</span> — which
            open model served it, how many tokens, how fast.
          </p>
        </div>
        <GremlinMark className="mark-shadow-lg hidden size-16 shrink-0 rotate-3 sm:block" />
      </div>

      {error && (
        <div role="alert" className="rounded-xl border-2 border-destructive/40 bg-destructive/[0.06] px-4 py-3 text-sm text-destructive">
          {error}
        </div>
      )}

      <div className="rise-in grid gap-3 sm:grid-cols-2 lg:grid-cols-4" style={stagger(2)}>
        <StatCard icon={<Sparkles className="size-3.5" />} value={String(stats.total)} label="model calls" sub="Requests sent to providers" accent />
        <StatCard
          icon={<Gauge className="size-3.5" />}
          value={stats.median == null ? "—" : `${Math.round(stats.median)}`}
          label="median tokens / sec"
          sub="across all calls"
        />
        <StatCard
          icon={<Percent className="size-3.5" />}
          value={calls.length ? `${Math.round((stats.cached / calls.length) * 100)}%` : "—"}
          label="cache hit rate"
          sub={`${stats.cached} of ${calls.length} served from cache`}
        />
        <StatCard
          icon={<Layers className="size-3.5" />}
          value={top ? `${Math.round((top[1] / Math.max(stats.total, 1)) * 100)}%` : "—"}
          label="top model share"
          sub={top ? top[0] : "no calls yet"}
        />
      </div>

      {calls.length === 0 && live ? <p role="status">Waiting for model calls…</p> : calls.length === 0 ? (
        <Card className="rise-in rounded-2xl border-2 border-dashed border-foreground/20 bg-card/70 py-0 shadow-none" style={stagger(3)}>
          <div className="flex flex-col gap-5 p-6 sm:flex-row sm:items-start">
            <GremlinMark mood="sleep" className="mark-shadow size-16 shrink-0 -rotate-3" />
            <div className="min-w-0 flex-1">
              <CardHeader className="p-0">
                <CardTitle className="flex items-center gap-2 font-display text-2xl font-semibold">
                  <Database className="size-5 text-muted-foreground" /> No model calls in this run
                </CardTitle>
                <CardDescription className="max-w-[62ch] leading-relaxed">
                  No model activity was recorded. For model-assisted runs, set{" "}
                  <span className="font-mono text-[12px] text-foreground">GREMLIN_LLM_API_KEY</span> and run again to see which open models served
                  each call, how many tokens it took, and how fast it came back.
                </CardDescription>
              </CardHeader>
              <div className="tape mt-4 flex items-center gap-3 overflow-x-auto rounded-xl border border-foreground/20 px-4 py-3 font-mono text-[12px] text-[#e4ecd4]">
                <span className="text-primer">$</span>
                <span>export GREMLIN_LLM_API_KEY=…</span>
                <span className="ml-auto hidden shrink-0 text-white/60 sm:inline">then release the gremlin again</span>
              </div>
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <span className="chip">fallback: code-only</span>
                <span className="chip">brain: off</span>
              </div>
            </div>
          </div>
        </Card>
      ) : (
        <>
          {stats.byModel.length > 0 && (
            <div className="rise-in rounded-2xl border-2 border-foreground/12 bg-card p-4" style={stagger(3)}>
              <div className="annotation mb-2 flex items-center justify-between gap-3">
                <span>which model served the calls</span>
                <span className="tabular-nums">{stats.total} calls</span>
              </div>
              <div className="flex h-3.5 w-full overflow-hidden rounded-full border border-foreground/15 bg-muted">
                {stats.byModel.map(([model, count], i) => (
                  <span
                    key={model}
                    title={`${model}: ${count}`}
                    className="h-full border-r-2 border-card last:border-r-0"
                    style={{ width: `${(count / stats.total) * 100}%`, background: MODEL_TONES[i % MODEL_TONES.length] }}
                  />
                ))}
              </div>
              <div className="mt-3 flex flex-wrap gap-x-5 gap-y-1.5">
                {stats.byModel.map(([model, count], i) => (
                  <span key={model} className="inline-flex items-center gap-1.5 font-mono text-[11px]">
                    <span aria-hidden className="size-2.5 rounded-[3px]" style={{ background: MODEL_TONES[i % MODEL_TONES.length] }} />
                    <span className="text-foreground">{model}</span>
                    <span className="text-muted-foreground tabular-nums">
                      {count} ({Math.round((count / stats.total) * 100)}%)
                    </span>
                  </span>
                ))}
              </div>
            </div>
          )}
          <Card className="rise-in gap-0 overflow-hidden rounded-2xl border-2 border-foreground/12 py-0 shadow-none" style={stagger(4)}>
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow className="border-b-2 border-foreground/10 bg-muted/50 hover:bg-muted/50">
                    <TableHead className="annotation h-9">task</TableHead>
                    <TableHead className="annotation h-9">served by</TableHead>
                    <TableHead className="annotation h-9 text-right">prompt tokens</TableHead>
                    <TableHead className="annotation h-9 text-right">completion tokens</TableHead>
                    <TableHead className="annotation h-9 text-right">latency</TableHead>
                    <TableHead className="annotation h-9 text-right">tokens/s</TableHead>
                    <TableHead className="annotation h-9">cached</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {calls.map((c) => (
                    <TableRow key={c.id} className="border-b border-dashed border-foreground/10 transition-colors duration-200 hover:bg-primer/15">
                      <TableCell className="font-mono text-[11.5px]">{c.task}</TableCell>
                      <TableCell className="font-mono text-[11.5px]">{c.servedModel ?? "—"}</TableCell>
                      <TableCell className="text-right font-mono text-[12px] tabular-nums">{c.promptTokens ?? "—"}</TableCell>
                      <TableCell className="text-right font-mono text-[12px] tabular-nums">{c.completionTokens ?? "—"}</TableCell>
                      <TableCell className="text-right font-mono text-[12px] tabular-nums">{c.latencyMs} ms</TableCell>
                      <TableCell className="text-right font-mono text-[12px] tabular-nums">{c.tokensPerSec ?? "—"}</TableCell>
                      <TableCell>
                        {c.cached ? (
                          <Badge className="rounded-full border border-ink/20 bg-primer px-2 font-mono text-[10px] font-medium text-ink hover:bg-primer">cached</Badge>
                        ) : (
                          <span className="font-mono text-[11px] text-muted-foreground">no</span>
                        )}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          </Card>
        </>
      )}
    </main>
  );
}
