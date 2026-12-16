import { useEffect, useMemo, useRef, useState } from "react";
import { CheckCircle2, CircleDashed, Clock, ListFilter, ShieldAlert, SlidersHorizontal, TriangleAlert } from "lucide-react";
import type { FindingView } from "@/types";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ScrollArea } from "@/components/ui/scroll-area";
import { GremlinMark } from "@/components/GremlinMark";
import { cn } from "@/lib/utils";

interface Props {
  findings: FindingView[];
  selectedId: string | null;
  onVisible: (rows: FindingView[]) => void;
  onSelect: (id: string) => void;
}

const SEVERITY_ORDER: Record<string, number> = { critical: 0, high: 1, medium: 2, low: 3 };

export function severityClass(severity: string): string {
  switch (severity) {
    case "critical":
      return "border-transparent bg-destructive text-destructive-foreground dark:bg-destructive/60";
    case "high":
      return "border-transparent bg-warning text-ink";
    case "medium":
      return "border-warning/40 bg-warning/15 text-foreground";
    default:
      return "border-foreground/15 text-muted-foreground";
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

/** Colour of the parts-tag stripe on a finding card. Reserved for state. */
export function statusAccent(f: FindingView): string {
  if (f.verdict?.decision === "bug") return "bg-destructive";
  if (f.verdict?.decision === "not-a-bug") return "bg-success";
  if (f.verdict) return "bg-muted-foreground/50";
  if (f.status === "confirmed") return "bg-destructive";
  if (f.status === "flaky" || f.status === "candidate") return "bg-warning";
  if (f.status === "not-reproduced") return "bg-muted-foreground/40";
  return "bg-foreground/25";
}

function StatusGlyph({ f }: { f: FindingView }) {
  if (f.verdict?.decision === "bug") return <CheckCircle2 className="size-4 text-destructive" />;
  if (f.verdict?.decision === "not-a-bug") return <CheckCircle2 className="size-4 text-success" />;
  if (f.verdict) return <Clock className="size-4 text-muted-foreground" />;
  if (f.status === "confirmed") return <ShieldAlert className="size-4 text-destructive" />;
  if (f.status === "flaky") return <TriangleAlert className="size-4 text-warning" />;
  if (f.status === "candidate") return <CircleDashed className="size-4 text-warning" />;
  return <CircleDashed className="size-4 text-muted-foreground" />;
}

function verdictStamp(f: FindingView): { text: string; tone: string } | null {
  if (!f.verdict) return null;
  switch (f.verdict.decision) {
    case "bug":
      return { text: "bug", tone: "border-destructive text-destructive dark:border-[#ff9d94] dark:text-[#ff9d94]" };
    case "not-a-bug":
      return { text: "cleared", tone: "border-success text-success" };
    case "duplicate":
      return { text: "dup", tone: "border-muted-foreground text-muted-foreground" };
    default:
      return { text: "info?", tone: "border-muted-foreground text-muted-foreground" };
  }
}

export function FindingsRail({ findings, selectedId, onSelect, onVisible }: Props) {
  const [state, setState] = useState("all");
  const [severity, setSeverity] = useState("all");

  const shown = useMemo(() => {
    return [...findings]
      .filter((f) => {
        if (state === "all") return true;
        if (state === "bug" || state === "not-a-bug" || state === "duplicate" || state === "needs-info") return f.verdict?.decision === state;
        if (state === "unreviewed") return !f.verdict;
        if (state === "stamped") return Boolean(f.verdict);
        return f.status === state;
      })
      .filter((f) => (severity === "all" ? true : f.severity === severity))
      .sort((a, b) => (SEVERITY_ORDER[a.severity] ?? 9) - (SEVERITY_ORDER[b.severity] ?? 9));
  }, [findings, state, severity]);
  useEffect(() => onVisible(shown), [onVisible, shown]);
  const selectedRow = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    selectedRow.current?.scrollIntoView({ block: "nearest" });
  }, [selectedId]);

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex items-center justify-between gap-2 border-b border-dashed border-foreground/15 px-4 py-2.5">
        <div className="flex items-center gap-2.5">
          <span className="panel-tab">01</span>
          <span className="flex items-center gap-1.5 font-display text-xl leading-none font-semibold">
            <ListFilter className="size-4 text-muted-foreground" />
            Findings
          </span>
        </div>
        <Badge variant="outline" className="rounded-full border-foreground/15 bg-background/60 px-2.5 font-mono text-[11px] font-normal tabular-nums">
          {shown.length === findings.length ? findings.length : `${shown.length}/${findings.length}`}
        </Badge>
      </div>

      <div className="flex items-center gap-2 border-b border-dashed bg-muted/30 px-4 py-2">
        <SlidersHorizontal className="size-3.5 shrink-0 text-muted-foreground" />
        <Select value={state} onValueChange={setState}>
          <SelectTrigger size="sm" className="h-8 min-w-0 flex-1 rounded-lg border-foreground/15 bg-background/60 text-xs shadow-none" aria-label="Filter by state">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Any state</SelectItem>
            <SelectItem value="confirmed">Confirmed</SelectItem>
            <SelectItem value="flaky">Flaky</SelectItem>
            <SelectItem value="not-reproduced">Not reproduced</SelectItem>
            <SelectItem value="candidate">Unverified</SelectItem>
            <SelectItem value="unreviewed">Unreviewed</SelectItem>
            <SelectItem value="stamped">Stamped (any verdict)</SelectItem>
            <SelectItem value="bug">Stamped bug</SelectItem>
            <SelectItem value="not-a-bug">Cleared</SelectItem>
            <SelectItem value="duplicate">Duplicate</SelectItem>
            <SelectItem value="needs-info">Needs info</SelectItem>
          </SelectContent>
        </Select>
        <Select value={severity} onValueChange={setSeverity}>
          <SelectTrigger size="sm" className="h-8 min-w-0 flex-1 rounded-lg border-foreground/15 bg-background/60 text-xs shadow-none" aria-label="Filter by severity">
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
        <div className="flex flex-col gap-2.5 p-3">
          {shown.length === 0 &&
            (findings.length === 0 ? (
              <div className="flex flex-col items-center gap-2.5 rounded-xl border-2 border-dashed border-foreground/15 px-4 py-7 text-center">
                <GremlinMark mood="sleep" className="size-10 -rotate-3" />
                <p className="max-w-[26ch] text-xs leading-relaxed text-muted-foreground">
                  No findings yet. They appear here as the gremlin triages what it saw.
                </p>
              </div>
            ) : (
              <p className="px-2 py-6 text-center text-sm text-muted-foreground">Nothing matches those filters.</p>
            ))}

          {shown.map((f) => {
            const selected = selectedId === f.id;
            const stamp = verdictStamp(f);
            return (
              <button
                key={f.id}
                ref={selected ? selectedRow : null}
                onClick={() => onSelect(f.id)}
                aria-pressed={selected}
                className={cn(
                  "group relative w-full overflow-hidden rounded-xl border-2 bg-card py-2.5 pr-3 pl-4 text-left transition-all duration-300 ease-[cubic-bezier(0.16,1,0.3,1)] outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50",
                  selected
                    ? "-translate-y-px border-foreground bg-primer/10 shadow-[3px_3px_0_0_var(--hard-shadow)]"
                    : "border-foreground/12 hover:-translate-y-px hover:border-foreground/35 hover:bg-background/60 hover:shadow-[2px_2px_0_0_color-mix(in_oklab,var(--hard-shadow)_14%,transparent)]",
                )}
              >
                {/* status stripe + punched ticket notches on the perforation line */}
                <span aria-hidden className={cn("absolute inset-y-0 left-0 w-1.5", statusAccent(f))} />
                <span aria-hidden className="stub-notch pointer-events-none absolute top-[-5px] left-[1px] size-2.5 rounded-full" />
                <span aria-hidden className="stub-notch pointer-events-none absolute bottom-[-5px] left-[1px] size-2.5 rounded-full" />

                <div className="flex items-center gap-2">
                  <StatusGlyph f={f} />
                  <span className="font-mono text-[11px] font-medium text-muted-foreground">{f.id}</span>
                  <Badge
                    variant="outline"
                    className={cn("ml-auto h-5 rounded-md px-1.5 font-mono text-[10px] font-medium tracking-wide uppercase", severityClass(f.severity))}
                  >
                    {f.severity}
                  </Badge>
                </div>

                <div className="mt-1.5 line-clamp-2 min-w-0 text-[13px] leading-snug font-medium [overflow-wrap:anywhere]">{f.title}</div>

                <div className="mt-1.5 flex items-center gap-1.5 text-[11.5px] text-muted-foreground">
                  <span>{statusLabel(f)}</span>
                  <span aria-hidden>·</span>
                  <span className="tabular-nums">
                    {f.steps.length} step{f.steps.length === 1 ? "" : "s"}
                  </span>
                  {stamp && (
                    <span
                      key={`${f.verdict?.decision}-${f.verdict?.at}`}
                      className={cn(
                        "stamp-in ml-auto inline-block rounded-[4px] border-2 px-1.5 py-px font-display text-[11px] leading-tight font-semibold tracking-wider uppercase",
                        stamp.tone,
                      )}
                    >
                      {stamp.text}
                    </span>
                  )}
                </div>
              </button>
            );
          })}
        </div>
      </ScrollArea>
    </div>
  );
}
