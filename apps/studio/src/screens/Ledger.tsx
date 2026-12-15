import { useEffect, useMemo, useState } from "react";
import { ArrowLeft, BookOpen, Database, Gauge, Layers, Percent, Sparkles } from "lucide-react";
import { api } from "@/api";
import type { ModelCallView } from "@/types";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { GremlinMark } from "@/components/GremlinMark";
import { cn } from "@/lib/utils";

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
    <Card className="gap-0 rounded-2xl border-foreground/12 py-4 shadow-none">
      <div className="px-4">
        <div className="flex items-center gap-2">
          <span
            className={cn(
              "flex size-6 shrink-0 items-center justify-center rounded-md ring-1",
              accent ? "bg-primer text-ink ring-ink/60" : "bg-foreground text-background ring-foreground/20",
            )}
          >
            {icon}
          </span>
          <span className="annotation truncate">{label}</span>
        </div>
        <div className="mt-2.5 truncate font-display text-3xl leading-none font-semibold tabular-nums" title={value}>
          {value}
        </div>
        {sub && (
          <div className="mt-1.5 truncate font-mono text-[10px] text-muted-foreground" title={sub}>
            {sub}
          </div>
        )}
      </div>
    </Card>
  );
}

export function Ledger({ runId, missing, onBack, onHome }: { runId: string; missing: boolean; onBack: () => void; onHome: () => void }) {
  const [calls, setCalls] = useState<ModelCallView[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api
      .ledger(runId)
      .then(setCalls)
      .catch((err: unknown) => setError(err instanceof Error ? err.message : String(err)));
  }, [runId]);

  const stats = useMemo(() => {
    const byModel = new Map<string, number>();
    let cached = 0;
    const speeds: number[] = [];
    for (const c of calls) {
      const key = c.servedModel ?? (c.cached ? "cache" : "unknown");
      byModel.set(key, (byModel.get(key) ?? 0) + 1);
      if (c.cached) cached += 1;
      if (c.tokensPerSec != null) speeds.push(c.tokensPerSec);
    }
    speeds.sort((a, b) => a - b);
    const median = speeds.length ? speeds[Math.floor(speeds.length / 2)] : null;
    return { byModel: [...byModel.entries()].sort((a, b) => b[1] - a[1]), cached, median, total: calls.length };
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
            <Button onClick={onHome} className="rounded-lg">
              <ArrowLeft /> Back to runs
            </Button>
          </Card>
        </div>
      </main>
    );
  }

  return (
    <main className="mx-auto flex w-full max-w-[1200px] flex-1 flex-col gap-6 px-4 py-6 sm:px-6">
      <div>
        <Button variant="ghost" size="sm" onClick={onBack} className="-ml-2 h-8 rounded-lg text-muted-foreground hover:text-foreground">
          <ArrowLeft /> Back to run
        </Button>
      </div>

      <div className="flex items-start justify-between gap-6">
        <div>
          <div className="annotation mb-2 flex items-center gap-1.5">
            <BookOpen className="size-3.5" /> fig. 03 — model ledger
          </div>
          <h1 className="font-display text-4xl leading-[0.95] font-semibold tracking-tight sm:text-5xl">
            How the gremlin used the model.
          </h1>
          <p className="mt-2 max-w-[62ch] text-sm leading-relaxed text-muted-foreground">
            Every Brain request for run{" "}
            <span className="rounded-md border border-foreground/15 bg-card px-1.5 py-0.5 font-mono text-[11px] text-foreground">{runId}</span> — which
            open model served it, how many tokens, how fast.
          </p>
        </div>
        <GremlinMark className="mark-shadow-lg hidden size-16 shrink-0 rotate-3 sm:block" />
      </div>

      {error && (
        <div role="alert" className="rounded-xl border border-destructive/30 bg-destructive/5 px-4 py-3 text-sm text-destructive">
          {error}
        </div>
      )}

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard icon={<Sparkles className="size-3.5" />} value={String(stats.total)} label="model calls" sub="Brain requests this run" accent />
        <StatCard
          icon={<Gauge className="size-3.5" />}
          value={stats.median == null ? "—" : `${Math.round(stats.median)}`}
          label="median tokens / sec"
          sub="across all calls"
        />
        <StatCard
          icon={<Percent className="size-3.5" />}
          value={stats.total ? `${Math.round((stats.cached / stats.total) * 100)}%` : "—"}
          label="cache hit rate"
          sub={`${stats.cached} of ${stats.total} served from cache`}
        />
        <StatCard
          icon={<Layers className="size-3.5" />}
          value={top ? `${Math.round((top[1] / Math.max(stats.total, 1)) * 100)}%` : "—"}
          label="top model share"
          sub={top ? top[0] : "no calls yet"}
        />
      </div>

      {calls.length === 0 ? (
        <Card className="rounded-2xl border-2 border-dashed border-foreground/20 bg-card/70 py-0 shadow-none">
          <div className="flex flex-col gap-5 p-6 sm:flex-row sm:items-start">
            <GremlinMark mood="sleep" className="mark-shadow size-16 shrink-0 -rotate-3" />
            <div className="min-w-0 flex-1">
              <CardHeader className="p-0">
                <CardTitle className="flex items-center gap-2 font-display text-2xl font-semibold">
                  <Database className="size-5 text-muted-foreground" /> No model calls in this run
                </CardTitle>
                <CardDescription className="max-w-[62ch] leading-relaxed">
                  The Brain was off, so every judgment used the code-only fallback. Set{" "}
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
                <Badge variant="outline" className="rounded-md border-foreground/15 bg-background/60 font-mono text-[10px] font-normal tracking-wide uppercase">
                  fallback: code-only
                </Badge>
                <Badge variant="outline" className="rounded-md border-foreground/15 bg-background/60 font-mono text-[10px] font-normal tracking-wide uppercase">
                  brain: off
                </Badge>
              </div>
            </div>
          </div>
        </Card>
      ) : (
        <>
          {stats.byModel.length > 1 && (
            <div className="flex flex-wrap gap-2">
              {stats.byModel.map(([model, count]) => (
                <Badge key={model} variant="outline" className="rounded-md border-foreground/15 bg-card font-mono text-[11px] font-normal">
                  {model}: {count} ({Math.round((count / stats.total) * 100)}%)
                </Badge>
              ))}
            </div>
          )}
          <Card className="gap-0 overflow-hidden rounded-2xl border-foreground/12 py-0 shadow-none">
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow className="border-b bg-muted/50 hover:bg-muted/50">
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
                    <TableRow key={c.id} className="border-b border-dashed border-foreground/10 hover:bg-primer/15">
                      <TableCell className="font-mono text-[11.5px]">{c.task}</TableCell>
                      <TableCell className="font-mono text-[11.5px]">{c.servedModel ?? "—"}</TableCell>
                      <TableCell className="text-right font-mono text-[12px] tabular-nums">{c.promptTokens ?? "—"}</TableCell>
                      <TableCell className="text-right font-mono text-[12px] tabular-nums">{c.completionTokens ?? "—"}</TableCell>
                      <TableCell className="text-right font-mono text-[12px] tabular-nums">{c.latencyMs} ms</TableCell>
                      <TableCell className="text-right font-mono text-[12px] tabular-nums">{c.tokensPerSec ?? "—"}</TableCell>
                      <TableCell>
                        {c.cached ? (
                          <Badge className="rounded-md border border-ink/20 bg-primer font-mono text-[10px] font-medium text-ink hover:bg-primer">cached</Badge>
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
