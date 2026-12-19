import { useMemo, type CSSProperties } from "react";
import { useQuery } from "@tanstack/react-query";
import { createPortal } from "react-dom";
import { ArrowLeft, BookOpen, Database, Gauge, Layers, Percent, Sparkles } from "lucide-react";
import { api } from "@/api";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { GremlinMark } from "@/components/GremlinMark";
import { Icon } from "@/components/icons";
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
    <div className="rounded-[20px] bg-card p-1 shadow-soft">
      <div className="flex h-full flex-col rounded-[16px] bg-paper px-3.5 py-3 sm:px-4 sm:py-3.5">
        <div className="flex items-center gap-2">
          <span
            className={cn(
              "flex size-6 shrink-0 items-center justify-center rounded-full border",
              accent ? "border-transparent bg-primer text-[#2a2826]" : "border-transparent bg-oat text-foreground",
            )}
          >
            {icon}
          </span>
          <span className="annotation leading-[1.2]">{label}</span>
        </div>
        <div className="mt-2.5 truncate text-[26px] leading-none font-semibold tabular-nums sm:mt-3 sm:text-[32px]" title={value}>
          {value}
        </div>
        {sub && (
          <div className="mt-2 line-clamp-2 font-mono text-[10px] leading-snug text-muted-foreground" title={sub}>
            {sub}
          </div>
        )}
      </div>
    </div>
  );
}

export function Ledger({ runId, running, missing, headerSlot, onBack, onHome }: { runId: string; running: boolean; missing: boolean; headerSlot: HTMLElement | null; onBack: () => void; onHome: () => void }) {
  const header = (
    <nav aria-label="Run views" className="segmented">
      <button type="button" onClick={onBack} className="flex h-8 items-center gap-1.5 rounded-[10px] px-2.5 text-[13.5px] outline-none focus-visible:ring-2 focus-visible:ring-ring">
        <Icon name="back" className="size-4" /> Run
      </button>
      <button type="button" aria-current="page" className="flex h-8 items-center gap-1.5 rounded-[10px] px-2.5 text-[13.5px] outline-none focus-visible:ring-2 focus-visible:ring-ring">
        <Icon name="ledger" className="size-4" /> Ledger
      </button>
    </nav>
  );
  const portal = headerSlot ? createPortal(header, headerSlot) : null;
  // Cached with the run screen's copy; refreshed every 2 seconds while the run is live.
  const ledger = useQuery({ queryKey: ["ledger", runId], queryFn: () => api.ledger(runId), refetchInterval: running ? 2000 : false });
  const calls = ledger.data ?? [];
  const error = ledger.error ? (ledger.error instanceof Error ? ledger.error.message : String(ledger.error)) : null;
  const live = running;

  const stats = useMemo(() => {
    const byModel = new Map<string, number>();
    let cached = 0;
    let prompt = 0;
    let promptCached = 0;
    let vision = 0;
    const speeds: number[] = [];
    for (const c of calls) {
      if (c.cached) {
        cached += 1;
        continue;
      }
      prompt += c.promptTokens ?? 0;
      promptCached += c.cachedPromptTokens ?? 0;
      if (c.vision) vision += 1;
      const key = c.servedModel ?? "unknown";
      byModel.set(key, (byModel.get(key) ?? 0) + 1);
      if (c.tokensPerSec != null) speeds.push(c.tokensPerSec);
    }
    speeds.sort((a, b) => a - b);
    const middle = Math.floor(speeds.length / 2);
    const median = speeds.length ? (speeds[middle] + speeds[Math.floor((speeds.length - 1) / 2)]) / 2 : null;
    return { byModel: [...byModel.entries()].sort((a, b) => b[1] - a[1]), cached, median, total: calls.length - cached, prompt, promptCached, vision };
  }, [calls]);

  const top = stats.byModel[0];

  if (missing) {
    return (
      <main className="mx-auto flex min-h-0 w-full max-w-[1200px] flex-1 flex-col overflow-y-auto px-4 py-5 sm:px-6 sm:py-6 lg:px-8">
        <div className="flex flex-1 items-center justify-center">
          <Card className="board max-w-md items-center gap-4 border-0 px-5 py-7 text-center sm:px-6 sm:py-8">
            <GremlinMark mood="sleep" className="size-14" />
            <div>
              <h1 className="text-[26px] leading-tight font-semibold">No ledger for this run.</h1>
              <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
                The run isn't on this machine, so there are no model calls to show.
              </p>
            </div>
            <Button onClick={onHome} className="rounded-[10px] px-4">
              <ArrowLeft /> Back to runs
            </Button>
          </Card>
        </div>
      </main>
    );
  }

  return (
    // The ledger is a long table: it scrolls inside the locked window, the window does not.
    <main className="min-h-0 flex-1 overflow-y-auto">
     <div className="mx-auto flex w-full max-w-[1200px] flex-col gap-4 px-4 py-5 sm:gap-6 sm:px-6 sm:py-6 lg:px-8">
      {portal}
      <div className="rise-in flex items-start justify-between gap-4 sm:gap-6" style={stagger(1)}>
        <div className="min-w-0">
          <div className="annotation mb-2 flex items-center gap-1.5">
            <BookOpen className="size-3.5" /> Model ledger
          </div>
          <h1 className="text-[26px] leading-[1.08] font-medium uppercase sm:text-[34px] lg:text-[40px]">How the gremlin used the model</h1>
          <p className="mt-2 max-w-[62ch] text-sm leading-relaxed text-muted-foreground">
            Every Brain request for run{" "}
            <span className="rounded-[6px] bg-muted px-1.5 py-0.5 font-mono text-[11px] text-foreground [overflow-wrap:anywhere]">{runId}</span> — which
            open model served it, how many tokens, how fast.
          </p>
        </div>
        <GremlinMark className="hidden size-14 shrink-0 sm:block" />
      </div>

      {error && (
        <div role="alert" className="rounded-[14px] border-[1.5px] border-destructive/40 bg-destructive/[0.06] px-3.5 py-2.5 text-sm text-destructive sm:px-4 sm:py-3">
          {error}
        </div>
      )}

      <div className="rise-in grid grid-cols-2 gap-2.5 sm:grid-cols-3 sm:gap-3 lg:grid-cols-5" style={stagger(2)}>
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
          label="answers reused"
          sub={`${stats.cached} of ${calls.length} answered from the local cache`}
        />
        <StatCard
          icon={<Database className="size-3.5" />}
          value={stats.prompt ? `${Math.round((stats.promptCached / stats.prompt) * 100)}%` : "—"}
          label="prompt cached by provider"
          sub={stats.prompt ? `${stats.promptCached.toLocaleString()} of ${stats.prompt.toLocaleString()} prompt tokens` : "no token counts yet"}
        />
        <StatCard
          icon={<Layers className="size-3.5" />}
          value={top ? `${Math.round((top[1] / Math.max(stats.total, 1)) * 100)}%` : "—"}
          label="top model share"
          sub={top ? top[0] : "no calls yet"}
        />
      </div>

      {calls.length === 0 && live ? <p role="status">Waiting for model calls…</p> : calls.length === 0 ? (
        <Card className="board rise-in border-[1.5px] border-dashed border-border py-0" style={stagger(3)}>
          <div className="flex flex-col gap-4 p-4 sm:flex-row sm:items-start sm:gap-5 sm:p-6">
            <GremlinMark mood="sleep" className="size-14 shrink-0" />
            <div className="min-w-0 flex-1">
              <CardHeader className="p-0">
                <CardTitle className="flex items-center gap-2 text-[20px] font-semibold">
                  <Database className="size-5 text-muted-foreground" /> No model calls in this run
                </CardTitle>
                <CardDescription className="max-w-[62ch] leading-relaxed">
                  No model activity was recorded. Start OpenCode&apos;s background server, or set{" "}
                  <span className="font-mono text-[12px] text-foreground">GREMLIN_LLM_API_KEY</span>, and run again to see which open models served
                  each call, how many tokens it took, and how fast it came back.
                </CardDescription>
              </CardHeader>
              <div className="tape mt-4 flex items-center gap-3 overflow-x-auto rounded-xl border border-foreground/20 px-4 py-3 font-mono text-[12px] text-[#e4ecd4]">
                <span className="text-primer">$</span>
                <span>opencode service start</span>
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
            <div className="board rise-in p-3.5 sm:p-4" style={stagger(3)}>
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
          <Card className="board rise-in gap-0 overflow-hidden border-0 py-0" style={stagger(4)}>
            <div className="overflow-x-auto">
              <Table className="min-w-[720px]">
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
                    <TableRow key={c.id} className="border-b border-border transition-colors duration-150 hover:bg-paper">
                      <TableCell className="font-mono text-[11.5px]">{c.task}</TableCell>
                      <TableCell className="font-mono text-[11.5px]">{c.servedModel ?? "—"}</TableCell>
                      <TableCell className="text-right font-mono text-[12px] tabular-nums">{c.promptTokens ?? "—"}</TableCell>
                      <TableCell className="text-right font-mono text-[12px] tabular-nums">{c.completionTokens ?? "—"}</TableCell>
                      <TableCell className="text-right font-mono text-[12px] tabular-nums">{c.latencyMs} ms</TableCell>
                      <TableCell className="text-right font-mono text-[12px] tabular-nums">{c.tokensPerSec ?? "—"}</TableCell>
                      <TableCell>
                        {c.cached ? (
                          <Badge className="rounded-[6px] border-0 bg-oat px-2 font-mono text-[10px] font-medium text-foreground hover:bg-oat">cached</Badge>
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
     </div>
    </main>
  );
}
