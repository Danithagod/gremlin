import { useEffect, useMemo, useState } from "react";
import { ArrowLeft, BookOpen, Database, Gauge, Layers, Percent, Sparkles } from "lucide-react";
import { api } from "@/api";
import type { ModelCallView } from "@/types";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

function StatCard({ icon, value, label }: { icon: React.ReactNode; value: string; label: string }) {
  return (
    <Card className="gap-2 py-4 shadow-sm">
      <CardContent className="px-4">
        <div className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
          {icon}
          {label}
        </div>
        <div className="mt-1.5 text-2xl font-semibold tabular-nums">{value}</div>
      </CardContent>
    </Card>
  );
}

export function Ledger({ runId, onBack }: { runId: string; onBack: () => void }) {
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
    return { byModel: [...byModel.entries()], cached, median, total: calls.length };
  }, [calls]);

  return (
    <main className="mx-auto flex w-full max-w-[1200px] flex-1 flex-col gap-6 px-4 py-6 sm:px-6">
      <div className="flex items-center gap-3">
        <Button variant="ghost" size="sm" onClick={onBack} className="-ml-2">
          <ArrowLeft /> Back to run
        </Button>
      </div>

      <div>
        <h1 className="text-2xl font-semibold tracking-tight">How the gremlin used the model</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Every Brain request for run <span className="font-mono text-xs">{runId}</span> — which open model served it, how many tokens, how fast.
        </p>
      </div>

      {error && <p className="text-sm text-destructive">{error}</p>}

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard icon={<Sparkles className="size-3.5" />} value={String(stats.total)} label="Model calls" />
        <StatCard icon={<Gauge className="size-3.5" />} value={stats.median == null ? "—" : `${Math.round(stats.median)}`} label="Median tokens per second" />
        <StatCard icon={<Percent className="size-3.5" />} value={stats.total ? `${Math.round((stats.cached / stats.total) * 100)}%` : "—"} label="Cache hit rate" />
        <StatCard
          icon={<Layers className="size-3.5" />}
          value={stats.byModel.length ? `${Math.round((stats.byModel[0]![1] / Math.max(stats.total, 1)) * 100)}%` : "—"}
          label={stats.byModel.length ? `Served by ${stats.byModel[0]![0]}` : "Served by —"}
        />
      </div>

      {calls.length === 0 ? (
        <Card className="shadow-sm">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <Database className="size-4" /> No model calls in this run
            </CardTitle>
            <CardDescription>
              The Brain was off, so every judgment used the code-only fallback. Set <span className="font-mono">GREMLIN_LLM_API_KEY</span> and run again to see
              which open models served each call.
            </CardDescription>
          </CardHeader>
        </Card>
      ) : (
        <>
          {stats.byModel.length > 1 && (
            <div className="flex flex-wrap gap-2">
              {stats.byModel.map(([model, count]) => (
                <Badge key={model} variant="secondary">
                  {model}: {count} ({Math.round((count / stats.total) * 100)}%)
                </Badge>
              ))}
            </div>
          )}
          <Card className="overflow-hidden py-0 shadow-sm">
            <Table>
              <TableHeader>
                <TableRow className="bg-muted/40 hover:bg-muted/40">
                  <TableHead>Task</TableHead>
                  <TableHead>Served by</TableHead>
                  <TableHead className="text-right">Prompt tokens</TableHead>
                  <TableHead className="text-right">Completion tokens</TableHead>
                  <TableHead className="text-right">Latency</TableHead>
                  <TableHead className="text-right">Tokens/s</TableHead>
                  <TableHead>Cached</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {calls.map((c) => (
                  <TableRow key={c.id}>
                    <TableCell className="font-mono text-xs">{c.task}</TableCell>
                    <TableCell className="font-mono text-xs">{c.servedModel ?? "—"}</TableCell>
                    <TableCell className="text-right tabular-nums">{c.promptTokens ?? "—"}</TableCell>
                    <TableCell className="text-right tabular-nums">{c.completionTokens ?? "—"}</TableCell>
                    <TableCell className="text-right tabular-nums">{c.latencyMs} ms</TableCell>
                    <TableCell className="text-right tabular-nums">{c.tokensPerSec ?? "—"}</TableCell>
                    <TableCell>{c.cached ? <Badge variant="secondary">cached</Badge> : "no"}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </Card>
        </>
      )}
    </main>
  );
}
