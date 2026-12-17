import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { DesignIssueView, FindingView, SurfaceView } from "@/types";
import { artifactUrl } from "@/api";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ScrollArea } from "@/components/ui/scroll-area";
import { GremlinMark } from "@/components/GremlinMark";
import { Icon } from "@/components/icons";
import { statusLabel } from "@/lib/findings";
import { cn } from "@/lib/utils";

export type PanelTab = "bugs" | "review" | "cleared" | "design" | "report";

/** Which list a finding belongs in: a verdict wins, then replay status. */
export function tabOf(f: FindingView): Exclude<PanelTab, "report" | "design"> {
  const decision = f.verdict?.decision;
  if (decision === "not-a-bug" || decision === "duplicate") return "cleared";
  if (decision === "bug") return "bugs";
  if (decision === "needs-info") return "review";
  return f.status === "confirmed" ? "bugs" : "review";
}

const TABS: { id: PanelTab; label: string; icon: "bug" | "review" | "cleared" | "design" | "report" }[] = [
  { id: "bugs", label: "Bugs", icon: "bug" },
  { id: "review", label: "Review", icon: "review" },
  { id: "cleared", label: "Cleared", icon: "cleared" },
  { id: "design", label: "Design", icon: "design" },
  { id: "report", label: "Report", icon: "report" },
];

const NOTES: Record<Exclude<PanelTab, "report" | "design">, string> = {
  bugs: "Reproduced in fresh browsers, or stamped a bug by you",
  review: "Seen but not confirmed: your call",
  cleared: "Stamped not a bug, or a duplicate",
};

const SEVERITY_ORDER: Record<string, number> = { critical: 0, high: 1, medium: 2, low: 3 };

const TAG: Record<Exclude<PanelTab, "report" | "design">, { text: string; className: string }> = {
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
  onExport: (() => void) | null;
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
  runId: string;
  design: DesignIssueView[];
}

export function FindingsPanel({ findings, selectedId, tab, onTab, onVisible, onSelect, detail, detailTitle, onCloseDetail, report, runId, design }: Props) {
  const [severity, setSeverity] = useState("all");
  const counts = useMemo(() => {
    const c = { bugs: 0, review: 0, cleared: 0 };
    for (const f of findings) c[tabOf(f)]++;
    return c;
  }, [findings]);

  const rows = useMemo(() => {
    if (tab === "report" || tab === "design") return [];
    return findings
      .filter((f) => tabOf(f) === tab && (severity === "all" || f.severity === severity))
      .sort((a, b) => (SEVERITY_ORDER[a.severity] ?? 9) - (SEVERITY_ORDER[b.severity] ?? 9));
  }, [findings, tab, severity]);
  useEffect(() => onVisible(rows), [onVisible, rows]);

  const selectedRow = useRef<HTMLButtonElement>(null);
  const listRows = useRef<HTMLDivElement>(null);
  // Keep the selected row visible inside the list's own scroll area only. scrollIntoView
  // would also scroll ancestor containers, which on stacked screens jumps past the stage.
  useEffect(() => {
    const row = selectedRow.current;
    const viewport = listRows.current?.closest('[data-slot="scroll-area-viewport"]') as HTMLElement | null;
    if (!row || !viewport) return;
    const rowBox = row.getBoundingClientRect();
    const viewBox = viewport.getBoundingClientRect();
    if (rowBox.top < viewBox.top) viewport.scrollTop += rowBox.top - viewBox.top - 8;
    else if (rowBox.bottom > viewBox.bottom) viewport.scrollTop += rowBox.bottom - viewBox.bottom + 8;
  }, [selectedId, tab]);

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div role="tablist" aria-label="Findings" className="segmented grid shrink-0 grid-cols-5">
        {TABS.map((t) => {
          const count = t.id === "report" ? null : t.id === "design" ? design.filter((d) => d.basis === "measured").length : counts[t.id];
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
              className="flex h-9 min-w-0 items-center justify-center gap-0.5 rounded-[10px] px-0 text-[12px] font-medium outline-none hover:bg-card/60 focus-visible:ring-2 focus-visible:ring-ring sm:gap-1 sm:px-0.5 sm:text-[12.5px] xl:gap-1.5 xl:text-[13px]"
            >
              <span className="truncate">{t.label}</span>
              {count != null && (
                <span
                  className={cn(
                    "hidden min-w-[15px] shrink-0 rounded-full px-1 text-[10px] leading-4 font-bold tabular-nums min-[360px]:inline sm:text-[10.5px]",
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
              className="flex h-8 shrink-0 items-center gap-1 rounded-[10px] border-[1.5px] border-input bg-card px-2 text-[13px] outline-none hover:border-ring focus-visible:ring-2 focus-visible:ring-ring"
            >
              <Icon name="back" className="size-4" /> Back
            </button>
            <span className="min-w-0 truncate font-mono text-[12px] text-muted-foreground">{detailTitle}</span>
          </div>
          <div className="min-h-0 flex-1 overflow-hidden rounded-[14px] border-[1.5px] border-border">{detail}</div>
        </div>
      ) : tab === "report" ? (
        <Report report={report} counts={counts} />
      ) : tab === "design" ? (
        <DesignList runId={runId} issues={design} />
      ) : (
        <>
          <div className="flex items-center gap-2 px-1 pt-2.5 pb-2 sm:pt-3">
            <span className="min-w-0 flex-1 text-[12px] leading-snug text-muted-foreground">{NOTES[tab]}</span>
            <Select value={severity} onValueChange={setSeverity}>
              <SelectTrigger size="sm" className="h-8 w-[118px] shrink-0 rounded-[10px] border-[1.5px] text-xs shadow-none" aria-label="Filter by severity">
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
            <div ref={listRows} className="flex flex-col gap-2 p-1">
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

const DESIGN_TAG: Record<DesignIssueView["severity"], string> = {
  high: "bg-destructive text-destructive-foreground",
  medium: "bg-oat text-foreground",
  low: "bg-muted text-muted-foreground",
};

/**
 * Design issues: each rests on measured facts the model cited, shown with the numbers and an
 * outlined crop. What the model saw with nothing measured behind it is listed apart, as opinion.
 */
function DesignList({ runId, issues }: { runId: string; issues: DesignIssueView[] }) {
  const measured = useMemo(
    () => issues.filter((i) => i.basis === "measured").sort((a, b) => (SEVERITY_ORDER[a.severity] ?? 9) - (SEVERITY_ORDER[b.severity] ?? 9)),
    [issues],
  );
  const opinions = issues.filter((i) => i.basis === "opinion");
  const [open, setOpen] = useState<string | null>(null);
  return (
    <>
      <div className="px-1 pt-2.5 pb-2 text-[12px] text-muted-foreground sm:pt-3">Measured on the rendered page, then judged by the model</div>
      <ScrollArea className="min-h-0 flex-1">
        <div className="flex flex-col gap-2 p-1">
          {measured.length === 0 && (
            <div className="flex flex-col items-center gap-2.5 rounded-[14px] border-[1.5px] border-dashed border-border px-4 py-8 text-center">
              <GremlinMark mood="sleep" className="size-9" />
              <p className="max-w-[30ch] text-[13px] leading-relaxed text-muted-foreground">
                {issues.length === 0
                  ? "No design review yet. Runs review their main pages after exploring; in a session, the agent calls gremlin_design."
                  : "Nothing measured out of line."}
              </p>
            </div>
          )}
          {measured.map((d) => {
            const expanded = open === d.id;
            return (
              <div key={d.id} className={cn("rounded-[14px] border-[1.5px] bg-card", expanded ? "border-ring" : "border-border")}>
                <button
                  type="button"
                  aria-expanded={expanded}
                  onClick={() => setOpen(expanded ? null : d.id)}
                  className="flex w-full flex-col items-start gap-1.5 rounded-[14px] p-3 text-left outline-none hover:bg-paper focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <span className="flex w-full items-center gap-2">
                    <span className={cn("shrink-0 rounded-[6px] px-2 py-0.5 text-[11px] font-bold tracking-[0.02em] uppercase", DESIGN_TAG[d.severity])}>{d.severity}</span>
                    <span className="shrink-0 font-mono text-[11px] text-muted-foreground">{d.id}</span>
                    <span className="ml-auto min-w-0 truncate font-mono text-[11px] text-muted-foreground">{d.viewports.join(" · ")}</span>
                  </span>
                  <span className="line-clamp-2 text-[14.5px] leading-snug font-semibold [overflow-wrap:anywhere]">{d.title}</span>
                  <span className="text-[12px] text-muted-foreground">
                    {pathOf(d.url)} · {d.facts.length} measurement{d.facts.length === 1 ? "" : "s"}
                    {d.facts.some((f) => f.basis === "tokens") ? " · against your tokens" : ""}
                  </span>
                </button>
                {expanded && (
                  <div className="flex flex-col gap-2.5 px-3 pb-3">
                    {d.crop && (
                      <a href={artifactUrl(runId, d.crop)} target="_blank" rel="noreferrer" className="block overflow-hidden rounded-[10px] border-[1.5px] border-border bg-paper">
                        <img src={artifactUrl(runId, d.crop)} alt={`${d.id}: the elements, outlined`} className="block h-auto w-full" />
                      </a>
                    )}
                    <ul className="flex flex-col gap-1.5">
                      {d.facts.map((f) => (
                        <li key={f.id} className="rounded-[10px] bg-paper px-2.5 py-2 text-[12.5px] leading-snug">
                          <span className="mr-1.5 font-mono text-[11px] text-muted-foreground">{f.kind}</span>
                          {f.message}
                          <span className="mt-0.5 block truncate font-mono text-[11px] text-muted-foreground">{f.selector}</span>
                        </li>
                      ))}
                    </ul>
                    {d.why && <p className="text-[13px] leading-relaxed text-muted-foreground">{d.why}</p>}
                    {d.fix && (
                      <p className="text-[13px] leading-relaxed">
                        <span className="annotation mr-1.5">Fix</span>
                        {d.fix}
                      </p>
                    )}
                  </div>
                )}
              </div>
            );
          })}
          {opinions.length > 0 && (
            <div className="mt-2 rounded-[14px] border-[1.5px] border-dashed border-border p-3">
              <div className="annotation mb-1.5">Opinions · nothing measured</div>
              <ul className="flex flex-col gap-1.5">
                {opinions.map((o) => (
                  <li key={o.id} className="text-[13px] leading-snug">
                    <span className="font-semibold">{o.title}</span>
                    {o.why && <span className="text-muted-foreground"> — {o.why}</span>}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      </ScrollArea>
    </>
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
        {report.onExport && (
          <button
            type="button"
            onClick={report.onExport}
            className="mt-1 flex h-10 items-center justify-center gap-2 rounded-[10px] bg-primary text-[14px] font-semibold text-primary-foreground outline-none hover:brightness-95 focus-visible:ring-2 focus-visible:ring-ring"
          >
            <Icon name="export" className="size-4" /> Export report
          </button>
        )}
      </div>
    </ScrollArea>
  );
}
