import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Eye, Loader2 } from "lucide-react";
import { api, artifactUrl } from "@/api";
import type { DesignIssueView } from "@/types";
import { duration, useAgent, useSince, type AgentItem } from "@/useAgent";
import { cn } from "@/lib/utils";

type Box = { x: number; y: number; w: number; h: number };
type Region = { x: number; y: number; width: number; height: number };

const time = (at: number) => new Date(at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

/** The viewport a design screenshot was taken at: its file name says (design/<id>-1280x800.png). */
function shotWidth(issue: DesignIssueView): number | null {
  const m = /(\d+)x(\d+)\.png$/.exec(issue.shot ?? "") ?? /^(\d+)x(\d+)$/.exec(issue.viewports[0] ?? "");
  return m ? Number(m[1]) : null;
}

/** The same boxes listed twice (one element seen at two widths) frame once. */
function boxesOf(issue: DesignIssueView): Box[] {
  const seen = new Set<string>();
  const out: Box[] = [];
  for (const f of issue.facts) {
    for (const b of f.boxes ?? []) {
      const key = `${b.x},${b.y},${b.w},${b.h}`;
      if (b.w > 0 && b.h > 0 && !seen.has(key)) {
        seen.add(key);
        out.push(b);
      }
    }
  }
  return out.slice(0, 8);
}

/** A region of a page screenshot, cut with CSS: the "Before" half of Look again. */
function RegionCrop({ src, region, pageWidth, alt }: { src: string; region: Region; pageWidth: number; alt: string }) {
  return (
    <div className="relative w-full overflow-hidden rounded-[10px] border-[1.5px] border-border bg-card" style={{ aspectRatio: `${region.width} / ${region.height}` }}>
      <img
        src={src}
        alt={alt}
        className="absolute max-w-none"
        style={{ width: `${(pageWidth / region.width) * 100}%`, left: `${(-region.x / region.width) * 100}%`, top: `${(-region.y / region.height) * 100}%` }}
      />
    </div>
  );
}

/** The agent's current step in a few words, for the pill: never its raw script or command. */
function stepLabel(item: AgentItem): string {
  if (item.kind === "thinking") return "thinking";
  if (item.kind !== "tool") return "writing to you";
  const g = item.gremlin?.find((x) => x.tool.includes("gremlin_"));
  if (g) return `Gremlin ${g.tool.replace(/^.*?gremlin_/, "")}`;
  const file = (item.text.split("\n")[0] ?? "").trim().split(/[\\/]/).pop() ?? "";
  const verbs: Record<string, string> = { read: "reading", edit: "editing", write: "writing", shell: "running a command", bash: "running a command", grep: "searching", glob: "finding files", execute: "running a script", webfetch: "reading the web" };
  const verb = verbs[item.name ?? ""] ?? "working";
  return ["reading", "editing", "writing"].includes(verb) && file ? `${verb} ${file.slice(0, 40)}` : verb;
}


/**
 * Focus on one design issue (decisions, 21 Dec 2026, asked for by Danish): the page it was
 * measured on, scrolled to the elements, each in a glowing frame. While the agent works on its
 * fix, the frame keeps glowing and the agent's latest step shows; "Look again" shoots that section
 * of the app as it is now, to set beside what Gremlin saw.
 */

export function FocusStage({ runId, issue, toolbar }: { runId: string; issue: DesignIssueView; toolbar?: ReactNode }) {
  const agent = useAgent();
  const session = agent.connected ? agent.session : null;
  const queryClient = useQueryClient();
  const fixes = useQuery({ queryKey: ["fixes", runId], queryFn: () => api.fixes(runId) });
  const record = fixes.data?.[issue.id];
  const sentAt = record?.sentAt ?? null;
  const working = sentAt != null && session?.busySince != null && session.busySince >= sentAt - 60_000;
  const finished = sentAt != null && !working && session?.idleAt != null && session.idleAt >= sentAt;
  const elapsed = useSince(working ? (session?.busySince ?? null) : null);
  const lastStep = working ? [...agent.items].reverse().find((i) => i.kind === "tool" || i.kind === "text" || i.kind === "thinking") : undefined;

  const look = record?.look ?? null;
  const [view, setView] = useState<"page" | "compare">("page");
  const [looking, setLooking] = useState(false);
  const [lookError, setLookError] = useState<string | null>(null);

  const scroller = useRef<HTMLDivElement>(null);
  const img = useRef<HTMLImageElement>(null);
  const [scale, setScale] = useState(0);
  const boxes = boxesOf(issue);
  const pageWidth = shotWidth(issue);

  useEffect(() => {
    setView("page");
    setLookError(null);
    setScale(0);
  }, [issue.id]);

  // Frames follow the picture's size; the first time, scroll the section into the middle.
  const scrolledFor = useRef<string | null>(null);
  useLayoutEffect(() => {
    const el = img.current;
    if (!el || view !== "page") return;
    const measure = () => {
      if (!el.naturalWidth) return;
      const s = el.clientWidth / (pageWidth ?? el.naturalWidth);
      setScale(s);
      const box = scroller.current;
      if (box && boxes[0] && scrolledFor.current !== issue.id) {
        scrolledFor.current = issue.id;
        const top = boxes[0].y * s - box.clientHeight / 2 + (boxes[0].h * s) / 2;
        box.scrollTo({ top: Math.max(0, top), behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
      }
    };
    measure();
    el.addEventListener("load", measure);
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => {
      el.removeEventListener("load", measure);
      ro.disconnect();
    };
  }, [issue.id, view, pageWidth, boxes.length]);

  const lookAgain = async () => {
    setLooking(true);
    setLookError(null);
    try {
      await api.look(runId, issue.id);
      await queryClient.invalidateQueries({ queryKey: ["fixes", runId] });
      setView("compare");
    } catch (err) {
      setLookError(err instanceof Error ? err.message : String(err));
    } finally {
      setLooking(false);
    }
  };

  const shotUrl = issue.shot ? artifactUrl(runId, issue.shot) : null;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-2 px-1.5 pt-1 pb-2.5 sm:gap-x-3 sm:px-2">
        <span className="annotation flex items-center gap-1.5 text-foreground">
          <span className={cn("size-2 rounded-full bg-destructive", working && "blink-dot")} />
          Design
        </span>
        <span className="min-w-[110px] flex-1 truncate text-[14px] font-semibold sm:min-w-[160px] sm:text-[15px]" title={`${issue.id} · ${issue.title}`}>
          {issue.id} · {issue.title}
        </span>
        {toolbar}
      </div>

      <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-[14px] border-[1.5px] border-border bg-paper">
        <div className="flex items-center gap-2 bg-muted px-2.5 py-2 sm:px-3">
          <span aria-hidden className="size-2.5 shrink-0 rounded-full bg-input" />
          <span aria-hidden className="size-2.5 shrink-0 rounded-full bg-input" />
          <span className="ml-1 min-w-0 max-w-[460px] flex-1 truncate rounded-[8px] bg-card px-2.5 py-1 font-mono text-[11.5px] text-muted-foreground sm:text-[12px]">{issue.url}</span>
          {(working || finished) && (
            <span
              title={working && lastStep ? `${stepLabel(lastStep)}: ${lastStep.text.slice(0, 300)}` : undefined}
              className="ml-auto flex max-w-[300px] min-w-0 shrink items-center gap-1.5 rounded-full bg-ink py-1 pr-2.5 pl-2 text-[11.5px] font-medium text-paper dark:bg-[#1d1c25] dark:text-foreground"
            >
              <span className={cn("size-1.5 shrink-0 rounded-full bg-primer", working && "blink-dot")} />
              <span className="min-w-0 truncate">
                {working ? (
                  <>
                    Agent fixing · <span className="tabular-nums">{duration(elapsed)}</span>
                    {lastStep && <span className="opacity-70"> · {stepLabel(lastStep)}</span>}
                  </>
                ) : (
                  "Agent finished · look again"
                )}
              </span>
            </span>
          )}
          {look && (
            <div role="tablist" aria-label="View" className={cn("segmented flex shrink-0", !(working || finished) && "ml-auto")}>
              {(["page", "compare"] as const).map((v) => (
                <button
                  key={v}
                  type="button"
                  role="tab"
                  aria-selected={view === v}
                  onClick={() => setView(v)}
                  className="h-7 rounded-[8px] px-2.5 text-[12px] font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  {v === "page" ? "Page" : "Before · Now"}
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="stage-bg relative min-h-[180px] flex-1 overflow-hidden sm:min-h-[200px]">
          {view === "compare" && look && shotUrl && pageWidth ? (
            <div className="absolute inset-0 overflow-auto p-3 sm:p-4">
              <div className="mx-auto grid grid-cols-1 gap-3 sm:grid-cols-2" style={{ maxWidth: Math.min(980, Math.max(320, look.region.width * 2) * 2 + 12) }}>
                <figure className="flex min-w-0 flex-col gap-1.5">
                  <figcaption className="annotation">Before · what Gremlin measured</figcaption>
                  <RegionCrop src={shotUrl} region={look.region} pageWidth={pageWidth} alt={`${issue.id} before`} />
                </figure>
                <figure className="flex min-w-0 flex-col gap-1.5">
                  <figcaption className="annotation">Now · {time(look.at)}</figcaption>
                  <img src={artifactUrl(runId, look.path)} alt={`${issue.id} now`} className="block w-full rounded-[10px] border-[1.5px] border-border bg-card" />
                </figure>
              </div>
            </div>
          ) : shotUrl ? (
            <div ref={scroller} className="absolute inset-0 overflow-auto p-2.5 sm:p-4">
              <div className="relative">
                <img ref={img} src={shotUrl} alt={`${issue.id}: the page it was measured on`} className="block h-auto w-full rounded-[6px]" />
                {scale > 0 &&
                  boxes.map((b, i) => (
                    <span
                      key={`${issue.id}-${i}`}
                      aria-hidden
                      className={cn("focus-glow absolute", working && "focus-glow-live")}
                      style={{ left: b.x * scale - 4, top: b.y * scale - 4, width: b.w * scale + 8, height: b.h * scale + 8 }}
                    />
                  ))}
              </div>
            </div>
          ) : issue.crop ? (
            <div className="absolute inset-0 grid place-items-center p-4">
              <img src={artifactUrl(runId, issue.crop)} alt={`${issue.id}: the elements, outlined`} className="max-h-full max-w-full rounded-[10px] border-[1.5px] border-border" />
            </div>
          ) : (
            <p className="absolute inset-0 grid place-items-center text-[13px] text-muted-foreground">No screenshot was kept for this issue.</p>
          )}

          <div className="absolute inset-x-2.5 bottom-2.5 flex flex-wrap items-center justify-end gap-2 sm:inset-x-4 sm:bottom-4">
            {lookError && <span className="max-w-full truncate rounded-[10px] bg-card px-2.5 py-1.5 text-[12px] text-destructive shadow-lift">{lookError}</span>}
            <button
              type="button"
              onClick={lookAgain}
              disabled={looking || boxes.length === 0}
              title={boxes.length === 0 ? "Gremlin kept no position for these elements" : "Shoot this section of your app as it is now"}
              className={cn(
                "flex h-9 shrink-0 items-center gap-1.5 rounded-[10px] px-3.5 text-[13px] font-semibold shadow-lift outline-none transition-all duration-200 focus-visible:ring-2 focus-visible:ring-ring active:translate-y-px disabled:opacity-60",
                finished ? "bg-primary text-primary-foreground hover:brightness-95" : "border-[1.5px] border-input bg-card hover:border-ring",
              )}
            >
              {looking ? <Loader2 className="size-4 animate-spin" /> : <Eye className="size-4" />}
              {looking ? "Looking…" : look ? "Look again" : "Look at it now"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
