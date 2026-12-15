import { useMemo, useState } from "react";
import { CheckCircle2, CircleDashed, Clock, Filter, ListFilter, ShieldAlert, TriangleAlert } from "lucide-react";
import type { FindingView } from "@/types";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ScrollArea } from "@/components/ui/scroll-area";
import { cn } from "@/lib/utils";

interface Props {
  findings: FindingView[];
  selectedId: string | null;
  onSelect: (id: string) => void;
}

const SEVERITY_ORDER: Record<string, number> = { critical: 0, high: 1, medium: 2, low: 3 };

export function severityClass(severity: string): string {
  switch (severity) {
    case "critical":
      return "border-transparent bg-destructive text-white";
    case "high":
      return "border-transparent bg-amber-500 text-white";
    case "medium":
      return "border-transparent bg-amber-100 text-amber-900 dark:bg-amber-500/20 dark:text-amber-200";
    default:
      return "";
  }
}

export function statusLabel(f: FindingView): string {
  if (f.verdict) {
    if (f.verdict.decision === "bug") return "Stamped bug";
    if (f.verdict.decision === "not-a-bug") return "Cleared";
    if (f.verdict.decision === "duplicate") return "Duplicate";
    return "Needs info";
  }
  switch (f.status) {
    case "confirmed":
      return "Confirmed";
    case "flaky":
      return "Flaky";
    case "not-reproduced":
      return "Not reproduced";
    default:
      return "Unverified";
  }
}

function StatusGlyph({ f }: { f: FindingView }) {
  if (f.verdict?.decision === "bug") return <CheckCircle2 className="size-4 text-destructive" />;
  if (f.verdict?.decision === "not-a-bug") return <CheckCircle2 className="size-4 text-emerald-600" />;
  if (f.verdict) return <Clock className="size-4 text-muted-foreground" />;
  if (f.status === "confirmed") return <ShieldAlert className="size-4 text-destructive" />;
  if (f.status === "flaky") return <TriangleAlert className="size-4 text-amber-500" />;
  if (f.status === "candidate") return <CircleDashed className="size-4 text-amber-500" />;
  return <CircleDashed className="size-4 text-muted-foreground" />;
}

export function FindingsRail({ findings, selectedId, onSelect }: Props) {
  const [state, setState] = useState("all");
  const [severity, setSeverity] = useState("all");

  const shown = useMemo(() => {
    return [...findings]
      .filter((f) => {
        if (state === "all") return true;
        if (state === "bug" || state === "not-a-bug" || state === "duplicate" || state === "needs-info") return f.verdict?.decision === state;
        if (state === "stamped") return Boolean(f.verdict);
        return f.status === state;
      })
      .filter((f) => (severity === "all" ? true : f.severity === severity))
      .sort((a, b) => (SEVERITY_ORDER[a.severity] ?? 9) - (SEVERITY_ORDER[b.severity] ?? 9));
  }, [findings, state, severity]);

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex items-center justify-between gap-2 border-b px-4 py-3">
        <div className="flex items-center gap-2 text-sm font-semibold">
          <ListFilter className="size-4 text-muted-foreground" />
          Findings
        </div>
        <Badge variant="secondary" className="tabular-nums">
          {findings.length}
        </Badge>
      </div>
      <div className="flex items-center gap-2 border-b px-4 py-2">
        <Filter className="size-3.5 shrink-0 text-muted-foreground" />
        <Select value={state} onValueChange={setState}>
          <SelectTrigger size="sm" className="h-8 flex-1 text-xs" aria-label="Filter by state">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Any state</SelectItem>
            <SelectItem value="confirmed">Confirmed</SelectItem>
            <SelectItem value="flaky">Flaky</SelectItem>
            <SelectItem value="not-reproduced">Not reproduced</SelectItem>
            <SelectItem value="bug">Stamped bug</SelectItem>
            <SelectItem value="not-a-bug">Cleared</SelectItem>
          </SelectContent>
        </Select>
        <Select value={severity} onValueChange={setSeverity}>
          <SelectTrigger size="sm" className="h-8 flex-1 text-xs" aria-label="Filter by severity">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Any severity</SelectItem>
            <SelectItem value="critical">Critical</SelectItem>
            <SelectItem value="high">High</SelectItem>
            <SelectItem value="medium">Medium</SelectItem>
            <SelectItem value="low">Low</SelectItem>
          </SelectContent>
        </Select>
      </div>

      <ScrollArea className="min-h-0 flex-1">
        <div className="flex flex-col gap-2 p-3">
          {shown.length === 0 && (
            <p className="px-2 py-6 text-center text-sm text-muted-foreground">
              {findings.length === 0 ? "No findings yet. They appear here as the gremlin triages what it saw." : "Nothing matches those filters."}
            </p>
          )}
          {shown.map((f) => {
            const selected = selectedId === f.id;
            return (
              <button
                key={f.id}
                onClick={() => onSelect(f.id)}
                aria-selected={selected}
                className={cn(
                  "group w-full rounded-lg border bg-card p-3 text-left shadow-xs transition-all hover:border-foreground/20 hover:shadow-sm",
                  selected && "border-primary ring-2 ring-primary/25",
                )}
              >
                <div className="flex items-center gap-2">
                  <StatusGlyph f={f} />
                  <span className="font-mono text-xs font-medium text-muted-foreground">{f.id}</span>
                  <Badge variant="outline" className={cn("ml-auto h-5 px-1.5 text-[10px] font-medium capitalize", severityClass(f.severity))}>
                    {f.severity}
                  </Badge>
                </div>
                <div className="mt-1.5 line-clamp-2 text-[13px] leading-snug font-medium">{f.title}</div>
                <div className="mt-1.5 flex items-center gap-1.5 text-xs text-muted-foreground">
                  <span>{statusLabel(f)}</span>
                  <span>·</span>
                  <span className="tabular-nums">
                    {f.steps.length} step{f.steps.length === 1 ? "" : "s"}
                  </span>
                </div>
              </button>
            );
          })}
        </div>
      </ScrollArea>
    </div>
  );
}
