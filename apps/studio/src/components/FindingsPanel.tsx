import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { FindingView, SurfaceView } from "@/types";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ScrollArea } from "@/components/ui/scroll-area";
import { GremlinMark } from "@/components/GremlinMark";
import { Icon } from "@/components/icons";
import { statusLabel } from "@/lib/findings";
import { cn } from "@/lib/utils";

export type PanelTab = "bugs" | "review" | "cleared" | "report";

/** Which list a finding belongs in: a verdict wins, then replay status. */
export function tabOf(f: FindingView): Exclude<PanelTab, "report"> {
  const decision = f.verdict?.decision;
  if (decision === "not-a-bug" || decision === "duplicate") return "cleared";
  if (decision === "bug") return "bugs";
  if (decision === "needs-info") return "review";
  return f.status === "confirmed" ? "bugs" : "review";
}

const TABS: { id: PanelTab; label: string; icon: "bug" | "review" | "cleared" | "report" }[] = [
  { id: "bugs", label: "Bugs", icon: "bug" },
  { id: "review", label: "Review", icon: "review" },
  { id: "cleared", label: "Cleared", icon: "cleared" },
  { id: "report", label: "Report", icon: "report" },
];

const NOTES: Record<Exclude<PanelTab, "report">, string> = {
  bugs: "Reproduced in fresh browsers, or stamped a bug by you",
  review: "Seen but not confirmed: your call",
  cleared: "Stamped not a bug, or a duplicate",
};

const SEVERITY_ORDER: Record<string, number> = { critical: 0, high: 1, medium: 2, low: 3 };

const TAG: Record<Exclude<PanelTab, "report">, { text: string; className: string }> = {
  bugs: { text: "Bug", className: "bg-destructive text-destructive-foreground" },
  review: { text: "Review", className: "bg-oat text-foreground" },
  cleared: { text: "Cleared", className: "bg-primer/45 text-foreground dark:bg-primer/25" },
};

export interface ReportData {
  steps: string;
  screens: number;
  modelCalls: string;
  elapsed: string;
  summaryText: string;
  precision?: { share: number; reviewed: number; byDetector: [string, { reviewed: number; bugs: number }][] };
  surfaces: SurfaceView[];
  exportHref: string | null;
}

interface Props {
  findings: FindingView[];
  selectedId: string | null;
  tab: PanelTab;
  onTab: (tab: PanelTab) => void;
  onVisible: (rows: FindingView[]) => void;
  onSelect: (id: string) => void;
  /** The open finding or step, shown in place of the list */
  detail: ReactNode | null;
  detailTitle: string;
  onCloseDetail: () => void;
  report: ReportData;
}

export function FindingsPanel({ findings, selectedId, tab, onTab, onVisible, onSelect, detail, detailTitle, onCloseDetail, report }: Props) {
  const [severity, setSeverity] = useState("all");
  const counts = useMemo(() => {
    const c = { bugs: 0, review: 0, cleared: 0 };
    for (const f of findings) c[tabOf(f)]++;
    return c;
  }, [findings]);

  const rows = useMemo(() => {
    if (tab === "report") return [];
    return findings
      .filter((f) => tabOf(f) === tab && (severity === "all" || f.severity === severity))
      .sort((a, b) => (SEVERITY_ORDER[a.severity] ?? 9) - (SEVERITY_ORDER[b.severity] ?? 9));
  }, [findings, tab, severity]);
  useEffect(() => onVisible(rows), [onVisible, rows]);

  const selectedRow = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    selectedRow.current?.scrollIntoView({ block: "nearest" });
  }, [selectedId, tab]);

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div role="tablist" aria-label="Findings" className="segmented grid grid-cols-4">
        {TABS.map((t) => {
          const count = t.id === "report" ? null : counts[t.id];
          return (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={tab === t.id && !detail}
              onClick={() => {
                onCloseDetail();
                onTab(t.id);
              }}
              className="flex h-9 min-w-0 items-center justify-center gap-1.5 rounded-[10px] text-[13px] font-medium outline-none hover:bg-card/60 focus-visible:ring-2 focus-visible:ring-ring"
            >
              <Icon name={t.icon} className="hidden size-4 xl:block" />
              <span className="truncate">{t.label}</span>
              {count != null && (
                <span
                  className={cn(
                    "min-w-[18px] rounded-full px-1.5 text-[11px] leading-[17px] font-bold tabular-nums",
                    t.id === "bugs" && count > 0 ? "bg-destructive text-destructive-foreground" : "bg-oat text-foreground",
                  )}
                >
                  {count}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {detail ? (
        <div className="mt-2 flex min-h-0 flex-1 flex-col">
          <div className="flex items-center gap-2 px-1 pb-2">
            <button
              type="button"
              onClick={onCloseDetail}
              className="flex h-8 items-center gap-1 rounded-[10px] border-[1.5px] border-input bg-card px-2 text-[13px] outline-none hover:border-ring focus-visible:ring-2 focus-visible:ring-ring"
            >
              <Icon name="back" className="size-4" /> Back
            </button>
            <span className="truncate font-mono text-[12px] text-muted-foreground">{detailTitle}</span>
          </div>
          <div className="min-h-0 flex-1 overflow-hidden rounded-[14px] border-[1.5px] border-border">{detail}</div>
        </div>
      ) : tab === "report" ? (
        <Report report={report} counts={counts} />
      ) : (
        <>
          <div className="flex items-center gap-2 px-1 pt-3 pb-2">
            <span className="min-w-0 flex-1 text-[12px] text-muted-foreground">{NOTES[tab]}</span>
            <Select value={severity} onValueChange={setSeverity}>
              <SelectTrigger size="sm" className="h-8 w-[118px] rounded-[10px] border-[1.5px] text-xs shadow-none" aria-label="Filter by severity">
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
            <div className="flex flex-col gap-2 p-1">
              {rows.length === 0 && (
                <div className="flex flex-col items-center gap-2.5 rounded-[14px] border-[1.5px] border-dashed border-border px-4 py-8 text-center">
                  <GremlinMark mood="sleep" className="size-9" />
                  <p className="max-w-[28ch] text-[13px] leading-relaxed text-muted-foreground">
                    {findings.length === 0
                      ? "No findings yet. They appear here as the gremlin triages what it saw."
                      : severity !== "all"
                        ? "Nothing at this severity here."
                        : tab === "cleared"
                          ? "Nothing cleared yet. Stamp a finding not a bug with C."
                          : "Nothing here right now."}
                  </p>
                </div>
              )}
              {rows.map((f) => {
                const selected = selectedId === f.id;
                const tag = TAG[tabOf(f)];
                return (
                  <button
                    key={f.id}
                    ref={selected ? selectedRow : null}
                    type="button"
                    onClick={() => onSelect(f.id)}
                    aria-pressed={selected}
                    className={cn(
                      "flex w-full flex-col items-start gap-1.5 rounded-[14px] border-[1.5px] p-3 text-left outline-none transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-ring",
                      selected ? "border-ring bg-paper" : "border-border bg-card hover:border-input hover:bg-paper",
                    )}
                  >
                    <span className="flex w-full items-center gap-2">
                      <span className={cn("rounded-[6px] px-2 py-0.5 text-[11px] font-bold tracking-[0.02em] uppercase", tag.className)}>{tag.text}</span>
                      <span className="font-mono text-[11px] text-muted-foreground">{f.id}</span>
                      <span className="ml-auto text-[11px] font-semibold text-muted-foreground capitalize">{f.severity}</span>
                    </span>
                    <span className="line-clamp-2 text-[14.5px] leading-snug font-semibold [overflow-wrap:anywhere]">{f.title}</span>
                    <span className="text-[12px] text-muted-foreground">
                      {statusLabel(f)} · {f.category} · {f.steps.length} step{f.steps.length === 1 ? "" : "s"}
                    </span>
                  </button>
                );
              })}
            </div>
          </ScrollArea>
        </>
      )}
    </div>
  );
}

function pathOf(url: string): string {
  try {
    const u = new URL(url);
    return u.pathname + u.search;
  } catch {
    return url;
  }
}

function Report({ report, counts }: { report: ReportData; counts: Record<"bugs" | "review" | "cleared", number> }) {
  const pages = useMemo(() => {
    const byPath = new Map<string, number>();
    for (const s of report.surfaces) byPath.set(pathOf(s.url), (byPath.get(pathOf(s.url)) ?? 0) + 1);
    return [...byPath.entries()];
  }, [report.surfaces]);
  const stats = [
    { label: "Steps", value: report.steps, note: report.elapsed },
    { label: "Screens", value: String(report.screens), note: `${pages.length} page${pages.length === 1 ? "" : "s"}` },
    { label: "Findings", value: String(counts.bugs + counts.review + counts.cleared), note: `${counts.bugs} bugs, ${counts.review} review, ${counts.cleared} cleared` },
    { label: "Model calls", value: report.modelCalls, note: "sent to the model" },
  ];
  return (
    <ScrollArea className="mt-1 min-h-0 flex-1">
      <div className="flex flex-col gap-3 p-1 pt-2">
        <div className="grid grid-cols-2 gap-2">
          {stats.map((s) => (
            <div key={s.label} className="flex flex-col gap-0.5 rounded-[14px] border-[1.5px] border-border bg-paper p-3">
              <span className="text-[12px] text-muted-foreground">{s.label}</span>
              <span className="text-[24px] leading-tight font-semibold tabular-nums">{s.value}</span>
              <span className="text-[11.5px] leading-snug text-muted-foreground">{s.note}</span>
            </div>
          ))}
        </div>
        {report.summaryText && <p className="px-1 text-[13px] leading-relaxed text-muted-foreground">{report.summaryText}</p>}
        {report.precision && (
          <div className="flex flex-col gap-1.5 rounded-[14px] border-[1.5px] border-border p-3">
            <span className="text-[13px] font-bold">
              Precision {Math.round(report.precision.share * 100)}% <span className="font-normal text-muted-foreground">· {report.precision.reviewed} reviewed</span>
            </span>
            <span className="text-[12px] text-muted-foreground">Bugs as a share of bug and clear verdicts, per detector.</span>
            {report.precision.byDetector.map(([name, c]) => (
              <span key={name} className="flex justify-between gap-2 border-t border-border pt-1.5 font-mono text-[11.5px]">
                <span className="truncate">{name}</span>
                <span className="tabular-nums">{c.bugs}/{c.reviewed} · {Math.round((c.bugs * 100) / c.reviewed)}%</span>
              </span>
            ))}
          </div>
        )}
        <span className="px-1 text-[13px] font-bold">Pages covered</span>
        <div className="flex flex-col gap-1.5 px-1">
          {pages.length === 0 && <span className="text-[13px] text-muted-foreground">None yet.</span>}
          {pages.map(([path, screens]) => (
            <span key={path} className="flex items-center gap-2.5 text-[13px]">
              <Icon name="cleared" className="size-4 text-stone" />
              <span className="min-w-0 truncate font-mono text-[12px]">{path}</span>
              <span className="ml-auto shrink-0 text-muted-foreground">{screens} screen{screens === 1 ? "" : "s"}</span>
            </span>
          ))}
        </div>
        {report.exportHref && (
          <a
            href={report.exportHref}
            target="_blank"
            rel="noreferrer"
            className="mt-1 flex h-10 items-center justify-center gap-2 rounded-[10px] bg-primary text-[14px] font-semibold text-primary-foreground outline-none hover:brightness-95 focus-visible:ring-2 focus-visible:ring-ring"
          >
            <Icon name="export" className="size-4" /> Export report
          </a>
        )}
      </div>
    </ScrollArea>
  );
}
