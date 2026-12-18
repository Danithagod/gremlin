import type { PlanResultView, PlanView } from "@/types";
import { ScrollArea } from "@/components/ui/scroll-area";
import { GremlinMark } from "@/components/GremlinMark";
import { cn } from "@/lib/utils";

type FeatureStatus = PlanResultView["features"][number]["status"];

const STATUS: Record<FeatureStatus | "planned", { text: string; className: string }> = {
  broken: { text: "Broken", className: "bg-destructive text-destructive-foreground" },
  blocked: { text: "Blocked", className: "bg-oat text-foreground" },
  ok: { text: "OK", className: "bg-primer/45 text-foreground dark:bg-primer/25" },
  "not-reached": { text: "Not reached", className: "border-[1.5px] border-dashed border-border text-muted-foreground" },
  planned: { text: "Planned", className: "border-[1.5px] border-border text-muted-foreground" },
};

const ENDED: Record<string, string> = {
  done: "Done",
  stuck: "Stuck",
  "step-cap": "Step cap",
  "stop-requested": "Out of time",
  "not-run": "Not run",
};

const KIND: Record<string, string> = { happy: "Main path", edge: "Edge", hostile: "Hostile" };

/**
 * The plan (PRD §9.11): what Gremlin understood the app to be, its features in dependency
 * order, the scenarios it chose, and the questions it asked. Once the run ends, each feature
 * shows what happened to it: coverage, scenario outcomes, findings, and what blocked it.
 */
export function PlanPanel({ plan, result, onFinding }: { plan: PlanView | null; result: PlanResultView | null; onFinding: (id: string) => void }) {
  if (!plan && !result?.planned) {
    return (
      <div className="mt-3 flex flex-col items-center gap-2.5 rounded-[14px] border-[1.5px] border-dashed border-border px-4 py-8 text-center">
        <GremlinMark mood="sleep" className="size-9" />
        <p className="max-w-[32ch] text-[13px] leading-relaxed text-muted-foreground">
          {result
            ? "No plan was written for this run, so coverage ran over the whole app."
            : "No plan yet. With the model on, a run writes one after exploring; an agent calls gremlin_plan."}
        </p>
        {result && <Coverage seen={result.features[0]?.coverage.seen ?? 0} tried={result.features[0]?.coverage.tried ?? 0} />}
      </div>
    );
  }
  const byId = new Map(result?.features.map((f) => [f.id, f]) ?? []);
  const names = new Map(plan?.features.map((f) => [f.id, f.name]) ?? []);
  const features = plan?.features ?? [];
  return (
    <>
      <div className="px-1 pt-2.5 pb-2 text-[12px] leading-snug text-muted-foreground sm:pt-3">
        {plan?.app || result?.app}
        {result?.reused && <span className="ml-1 font-medium text-foreground">Reused from gremlin.plan.json.</span>}
      </div>
      <ScrollArea className="min-h-0 flex-1">
        <ol className="flex flex-col gap-2 p-1">
          {features.map((f, i) => {
            const r = byId.get(f.id);
            const status = STATUS[r?.status ?? "planned"];
            const outcomes = new Map(r?.scenarios.map((s) => [s.id, s]) ?? []);
            return (
              <li key={f.id} className="rounded-[14px] border-[1.5px] border-border bg-card p-3">
                <div className="flex items-center gap-2">
                  <span className="shrink-0 font-mono text-[11px] text-muted-foreground">{i + 1}</span>
                  <span className="min-w-0 flex-1 truncate text-[14.5px] font-semibold">{f.name}</span>
                  <span className={cn("shrink-0 rounded-[6px] px-2 py-0.5 text-[11px] font-bold tracking-[0.02em] uppercase", status.className)}>{status.text}</span>
                </div>
                {f.purpose && <p className="mt-1 text-[12.5px] leading-snug text-muted-foreground">{f.purpose}</p>}
                <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11.5px] text-muted-foreground">
                  {f.pages.length > 0 && <span className="font-mono [overflow-wrap:anywhere]">{f.pages.join(" ")}</span>}
                  {f.dependsOn.length > 0 && <span>after {f.dependsOn.map((d) => names.get(d) ?? d).join(", ")}</span>}
                  {r && <Coverage seen={r.coverage.seen} tried={r.coverage.tried} />}
                </div>
                {r?.blockedBy?.length ? (
                  <p className="mt-1.5 text-[12.5px] leading-snug">
                    Blocked by {r.blockedBy.map((d) => names.get(d) ?? d).join(", ")}: fix that first, then run again.
                  </p>
                ) : null}
                {f.scenarios.length > 0 && (
                  <ul className="mt-2 flex flex-col gap-1">
                    {f.scenarios.map((s) => {
                      const o = outcomes.get(s.id);
                      return (
                        <li key={s.id} className="flex items-baseline gap-2 rounded-[10px] bg-paper px-2.5 py-1.5 text-[12.5px] leading-snug">
                          <span className="w-[64px] shrink-0 text-[11px] text-muted-foreground">{KIND[s.kind] ?? s.kind}</span>
                          <span className="min-w-0 flex-1" title={`${s.goal} Success: ${s.success}`}>
                            {s.title}
                          </span>
                          <span className={cn("shrink-0 text-[11.5px]", o?.ended === "done" ? "font-semibold" : "text-muted-foreground")}>
                            {o ? (ENDED[o.ended] ?? o.ended) : r ? "Not run" : ""}
                          </span>
                        </li>
                      );
                    })}
                  </ul>
                )}
                {r && r.findings.length > 0 && (
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {r.findings.map((id) => (
                      <button
                        key={id}
                        type="button"
                        onClick={() => onFinding(id)}
                        className="rounded-[8px] border-[1.5px] border-input bg-card px-1.5 py-0.5 font-mono text-[11.5px] outline-none hover:border-ring focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        {id}
                      </button>
                    ))}
                  </div>
                )}
              </li>
            );
          })}
        </ol>
        {plan && plan.questions.length > 0 && (
          <div className="m-1 mt-2 rounded-[14px] border-[1.5px] border-dashed border-border p-3">
            <div className="annotation mb-1.5">Questions for the team</div>
            <ul className="flex flex-col gap-2">
              {plan.questions.map((q) => (
                <li key={q.id} className="text-[13px] leading-snug">
                  <span className="font-semibold">{q.question}</span>
                  <span className="mt-0.5 block text-[12px] text-muted-foreground">
                    {q.answer ? `Answered: ${q.answer}` : `Assumed: ${q.default}`}
                    {q.why ? ` · ${q.why}` : ""}
                  </span>
                </li>
              ))}
            </ul>
            <p className="mt-2 text-[11.5px] text-muted-foreground">An agent answers these with gremlin_plan; unanswered ones take their default.</p>
          </div>
        )}
        {result && result.unplanned.length > 0 && (
          <p className="m-1 mt-2 px-1 text-[12px] leading-snug text-muted-foreground">
            Reached but in no feature: <span className="font-mono [overflow-wrap:anywhere]">{result.unplanned.join(" ")}</span>
          </p>
        )}
      </ScrollArea>
    </>
  );
}

function Coverage({ seen, tried }: { seen: number; tried: number }) {
  if (!seen) return null;
  return (
    <span className="tabular-nums">
      {tried}/{seen} controls tried
    </span>
  );
}
