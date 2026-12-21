import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { DesignIssueView, DesignSystemView, FindingView, PlanResultView, PlanView, SurfaceView } from "@/types";
import { api, artifactUrl } from "@/api";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ScrollArea } from "@/components/ui/scroll-area";
import { GremlinMark } from "@/components/GremlinMark";
import { PlanPanel } from "@/components/PlanPanel";
import { FixWithAgent } from "@/components/FixWithAgent";
import { Icon } from "@/components/icons";
import { statusLabel } from "@/lib/findings";
import { cn } from "@/lib/utils";
import { toast } from "sonner";

export type PanelTab = "bugs" | "review" | "cleared" | "plan" | "design" | "report";
type ListTab = Exclude<PanelTab, "report" | "design" | "plan">;

/** Which list a finding belongs in: a verdict wins, then replay status. */
export function tabOf(f: FindingView): ListTab {
  const decision = f.verdict?.decision;
  if (decision === "not-a-bug" || decision === "duplicate") return "cleared";
  if (decision === "bug") return "bugs";
  if (decision === "needs-info") return "review";
  return f.status === "confirmed" ? "bugs" : "review";
}

const TABS: { id: PanelTab; label: string }[] = [
  { id: "bugs", label: "Bugs" },
  { id: "review", label: "Review" },
  { id: "cleared", label: "Cleared" },
  { id: "plan", label: "Plan" },
  { id: "design", label: "Design" },
  { id: "report", label: "Report" },
];

const NOTES: Record<ListTab, string> = {
  bugs: "Reproduced in fresh browsers, or stamped a bug by you",
  review: "Seen but not confirmed: your call",
  cleared: "Stamped not a bug, or a duplicate",
};

const SEVERITY_ORDER: Record<string, number> = { critical: 0, high: 1, medium: 2, low: 3 };

const TAG: Record<ListTab, { text: string; className: string }> = {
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
  plan: PlanView | null;
  planResult: PlanResultView | null;
  designSystem: DesignSystemView | null;
  /** The design issue open in the Design tab, for the stage to focus on (null when none) */
  onFocusDesign?: (issue: DesignIssueView | null) => void;
  /** A planning run: it maps the app and looks for no bugs */
  planning?: boolean;
}

export function FindingsPanel({ findings, selectedId, tab, onTab, onVisible, onSelect, detail, detailTitle, onCloseDetail, report, runId, design, plan, planResult, designSystem, onFocusDesign, planning = false }: Props) {
  const [severity, setSeverity] = useState("all");
  const counts = useMemo(() => {
    const c = { bugs: 0, review: 0, cleared: 0 };
    for (const f of findings) c[tabOf(f)]++;
    return c;
  }, [findings]);

  const rows = useMemo(() => {
    if (tab === "report" || tab === "design" || tab === "plan") return [];
    return findings
      .filter((f) => tabOf(f) === tab && (severity === "all" || f.severity === severity))
      .sort((a, b) => (SEVERITY_ORDER[a.severity] ?? 9) - (SEVERITY_ORDER[b.severity] ?? 9));
  }, [findings, tab, severity]);
  useEffect(() => onVisible(rows), [onVisible, rows]);

  const selectedRow = useRef<HTMLButtonElement>(null);
  const listRows = useRef<HTMLDivElement>(null);
  const detailOpen = detail != null;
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
  }, [selectedId, tab, detailOpen]);

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div role="tablist" aria-label="Findings" className="segmented shrink-0 overflow-x-auto [scrollbar-width:none]">
        {TABS.map((t) => {
          const count = t.id === "report" || t.id === "plan" ? null : t.id === "design" ? design.filter((d) => d.basis === "measured").length : counts[t.id];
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
              className="flex h-9 flex-auto shrink-0 items-center justify-center gap-0.5 rounded-[10px] px-1 text-[12px] font-medium whitespace-nowrap outline-none hover:bg-card/60 focus-visible:ring-2 focus-visible:ring-ring sm:text-[12.5px] xl:gap-1.5 xl:text-[13px]"
            >
              <span>{t.label}</span>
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
      ) : tab === "plan" ? (
        <PlanPanel plan={plan} result={planResult} onFinding={onSelect} />
      ) : tab === "design" ? (
        <DesignList runId={runId} issues={design} system={designSystem} onFocus={onFocusDesign} />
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
                    {findings.length === 0 && planning
                      ? "This run maps the app to plan the tests. It does not look for bugs: open Plan to see what it found."
                      : findings.length === 0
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
                      selected ? "border-ring bg-paper" : "border-border bg-card hover:border-input hover:bg-paper dark:bg-paper/70",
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
function DesignList({ runId, issues, system, onFocus }: { runId: string; issues: DesignIssueView[]; system: DesignSystemView | null; onFocus?: (issue: DesignIssueView | null) => void }) {
  const measured = useMemo(
    () => issues.filter((i) => i.basis === "measured").sort((a, b) => (SEVERITY_ORDER[a.severity] ?? 9) - (SEVERITY_ORDER[b.severity] ?? 9)),
    [issues],
  );
  const opinions = issues.filter((i) => i.basis === "opinion");
  const [open, setOpen] = useState<string | null>(null);
  const openIssue = open ? (measured.find((d) => d.id === open) ?? null) : null;
  useEffect(() => {
    onFocus?.(openIssue);
  }, [onFocus, openIssue]);
  useEffect(() => () => onFocus?.(null), [onFocus]);
  // The learned system on disk for this run, and whether the project already has an accepted one.
  const [onDisk, setOnDisk] = useState<{ has: boolean; accepted: boolean } | null>(null);
  const [acceptState, setAcceptState] = useState<{ busy: boolean; note: string | null; error: boolean; done: boolean }>({ busy: false, note: null, error: false, done: false });
  const [variants, setVariants] = useState<Record<string, "busy" | "done" | "error">>({});
  useEffect(() => {
    let live = true;
    api
      .designSystem(runId)
      .then((d) => live && setOnDisk({ has: Boolean(d.system) && d.runId === runId, accepted: d.accepted }))
      .catch(() => live && setOnDisk(null));
    return () => {
      live = false;
    };
  }, [runId, system?.screens]);
  const accept = () => {
    setAcceptState({ busy: true, note: null, error: false, done: false });
    api
      .acceptDesignSystem(runId)
      .then((r) => {
        const files = r.files.map((f) => f.split(/[\\/]/).pop()).join(" and ");
        setAcceptState({ busy: false, note: `Saved ${files} in your project. Later runs check against it.`, error: false, done: true });
        setOnDisk((d) => (d ? { ...d, accepted: true } : d));
        toast.success("Design system accepted", { description: `Saved ${files} in your project.` });
      })
      .catch((err: Error) => {
        setAcceptState({ busy: false, note: err.message, error: true, done: false });
        toast.error("Could not accept the design system", { description: err.message });
      });
  };
  const keepVariant = (issueId: string) => {
    setVariants((v) => ({ ...v, [issueId]: "busy" }));
    api
      .acceptVariant(runId, issueId)
      .then(() => {
        setVariants((v) => ({ ...v, [issueId]: "done" }));
        setOnDisk((d) => (d ? { ...d, accepted: true } : d));
      })
      .catch(() => setVariants((v) => ({ ...v, [issueId]: "error" })));
  };
  return (
    <>
      <div className="px-1 pt-2.5 pb-2 text-[12px] leading-snug text-muted-foreground sm:pt-3">
        Measured on the rendered page, then judged by the model
        {system && (
          <span className="mt-0.5 block">
            Learned from {system.screens} screen{system.screens === 1 ? "" : "s"}: {system.variants} component variant{system.variants === 1 ? "" : "s"}, {system.drift} near-duplicate{system.drift === 1 ? "" : "s"}. DESIGN.md is in the run folder.
          </span>
        )}
        {system?.reference && (
          <span className="mt-0.5 block">
            Tokens from <span className="font-mono text-[11px]">{system.reference.sources.join(", ")}</span>
            {system.reference.auto ? ", found in the project (none were set)" : ""}
          </span>
        )}
        {system?.tokenContrast && system.tokenContrast.length > 0 && (
          <span className="mt-2 block rounded-[10px] bg-paper px-2.5 py-2 text-foreground">
            <span className="annotation mb-1 block">Token pairs under AA</span>
            {system.tokenContrast.slice(0, 4).map((t) => (
              <span key={`${t.text}|${t.surface}`} className="block text-[12px] leading-snug [overflow-wrap:anywhere]">
                <span className="font-mono text-[11px]">{t.text}</span> on <span className="font-mono text-[11px]">{t.surface}</span>
                <span className="text-muted-foreground">
                  {" "}
                  {t.ratio.toFixed(2)}:1{t.fails === "body" ? ", large text only" : ""}
                  {t.seenOn.length ? ` · measured on ${t.seenOn.slice(0, 2).join(", ")}${t.seenOn.length > 2 ? ` +${t.seenOn.length - 2}` : ""}` : " · not seen on the pages reviewed"}
                </span>
              </span>
            ))}
            {system.tokenContrast.length > 4 && <span className="block text-[11.5px] text-muted-foreground">and {system.tokenContrast.length - 4} more in DESIGN.md</span>}
          </span>
        )}
        {onDisk?.has && (
          <span className="mt-2 flex flex-wrap items-center gap-x-2.5 gap-y-1.5">
            <button
              type="button"
              onClick={accept}
              disabled={acceptState.busy || acceptState.done}
              className={cn(
                "flex h-8 shrink-0 items-center gap-1.5 rounded-[10px] border-[1.5px] px-3 text-[12.5px] font-semibold outline-none transition-colors duration-200 focus-visible:ring-2 focus-visible:ring-ring active:translate-y-px",
                acceptState.done ? "border-success/35 bg-success/10 text-success" : "border-border bg-card text-foreground hover:bg-paper disabled:opacity-60",
              )}
            >
              {acceptState.done && <Icon name="cleared" className="size-4" />}
              {acceptState.busy ? "Accepting…" : acceptState.done ? "Accepted" : onDisk.accepted ? "Accept this run's system instead" : "Accept as the design system"}
            </button>
            <span className={cn("min-w-0 text-[11.5px] leading-snug", acceptState.error ? "text-destructive" : acceptState.done && "text-foreground")}>
              {acceptState.note ?? (onDisk.accepted ? "The project has an accepted system (gremlin.design.json); runs check against it." : "Writes gremlin.design.json and DESIGN.md; later runs check against them.")}
            </span>
          </span>
        )}
      </div>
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
              <div key={d.id} className={cn("rounded-[14px] border-[1.5px] bg-card dark:bg-paper/70", expanded ? "border-ring" : "border-border")}>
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
                    {pagesLine(d)} · {d.facts.length} measurement{d.facts.length === 1 ? "" : "s"}
                    {d.facts.some((f) => f.basis === "tokens") ? " · against your tokens" : ""}
                  </span>
                  {d.token && (
                    <span className="max-w-full rounded-[6px] bg-paper px-1.5 py-0.5 font-mono text-[11px] [overflow-wrap:anywhere]">
                      {d.token} · fix the token once
                    </span>
                  )}
                </button>
                {expanded && (
                  <div className="flex flex-col gap-2.5 px-3 pb-3">
                    {d.compare && d.crop ? (
                      <div className="grid grid-cols-2 gap-2">
                        {[
                          { src: d.compare.crop, label: `Elsewhere · ${d.compare.label}` },
                          { src: d.crop, label: `Here · ${pathOf(d.url)}` },
                        ].map((c) => (
                          <a key={c.src} href={artifactUrl(runId, c.src)} target="_blank" rel="noreferrer" className="flex min-w-0 flex-col gap-1">
                            <span className="truncate text-[11px] text-muted-foreground">{c.label}</span>
                            <span className="grid min-h-16 place-items-center overflow-hidden rounded-[10px] border-[1.5px] border-border bg-paper p-2">
                              <img src={artifactUrl(runId, c.src)} alt={c.label} className="block h-auto max-w-full" />
                            </span>
                          </a>
                        ))}
                      </div>
                    ) : d.crop ? (
                      <a href={artifactUrl(runId, d.crop)} target="_blank" rel="noreferrer" className="block overflow-hidden rounded-[10px] border-[1.5px] border-border bg-paper">
                        <img src={artifactUrl(runId, d.crop)} alt={`${d.id}: the elements, outlined`} className="block h-auto w-full" />
                      </a>
                    ) : null}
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
                    <FixWithAgent key={`${runId}:${d.id}`} runId={runId} kind="design" id={d.id} canReplay={false} />
                    {d.compare && (
                      <span className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5">
                        <button
                          type="button"
                          onClick={() => keepVariant(d.id)}
                          disabled={variants[d.id] === "busy" || variants[d.id] === "done"}
                          className="h-8 shrink-0 rounded-[10px] border-[1.5px] border-border bg-card px-3 text-[12.5px] font-semibold outline-none transition-colors duration-200 hover:bg-paper focus-visible:ring-2 focus-visible:ring-ring active:translate-y-px disabled:opacity-60"
                        >
                          {variants[d.id] === "done" ? "Kept as a variant" : variants[d.id] === "busy" ? "Saving…" : "It's an intended variant"}
                        </button>
                        <span className={cn("min-w-0 text-[11.5px] leading-snug text-muted-foreground", variants[d.id] === "error" && "text-destructive")}>
                          {variants[d.id] === "done"
                            ? "Added to gremlin.design.json: later runs will not flag it."
                            : variants[d.id] === "error"
                              ? "Could not save it. Is the run's design system still on disk?"
                              : "Adds this style to the accepted system."}
                        </span>
                      </span>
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

/** Where a design issue was measured: its first page, and how many more share it. */
function pagesLine(d: DesignIssueView): string {
  const pages = d.pages?.length ? d.pages : [pathOf(d.url)];
  if (pages.length === 1) return pages[0]!;
  if (pages.length <= 3) return pages.join(", ");
  return `${pages.slice(0, 2).join(", ")} and ${pages.length - 2} more pages`;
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
