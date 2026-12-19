import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2, Plus, X } from "lucide-react";
import { toast } from "sonner";
import { api } from "@/api";
import type { PlanReviewBody, PlanView } from "@/types";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

const KIND: Record<string, string> = { happy: "Main path", edge: "Edge", hostile: "Hostile" };

const Tick = ({ on }: { on: boolean }) => (
  <span
    aria-hidden
    className={cn(
      "mt-0.5 flex size-4 shrink-0 items-center justify-center rounded-[4px] border-[1.5px]",
      on ? "border-transparent bg-primer text-[#2a2826]" : "border-input",
    )}
  >
    {on && (
      <svg viewBox="0 0 12 12" className="size-2.5" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M2.5 6.2 5 8.5 9.5 3.5" />
      </svg>
    )}
  </span>
);

/** A checklist row: a real checkbox, drawn like the mode toggles. */
function CheckRow({ on, onChange, children, note }: { on: boolean; onChange: (on: boolean) => void; children: ReactNode; note?: string }) {
  return (
    <label className="flex cursor-pointer items-start gap-2.5 rounded-[10px] px-2 py-1.5 text-[13px] leading-snug hover:bg-muted has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring">
      <input type="checkbox" checked={on} onChange={(e) => onChange(e.target.checked)} className="sr-only" />
      <Tick on={on} />
      <span className={cn("min-w-0 flex-1", !on && "text-muted-foreground line-through decoration-border")}>{children}</span>
      {note && <span className="shrink-0 text-[11px] text-muted-foreground">{note}</span>}
    </label>
  );
}

/** One line of short text with an Add button: a flow, or something meant to be that way. */
function AddLine({ label, placeholder, onAdd }: { label: string; placeholder: string; onAdd: (text: string) => void }) {
  const [text, setText] = useState("");
  const add = () => {
    if (!text.trim()) return;
    onAdd(text.trim());
    setText("");
  };
  return (
    <div className="flex items-center gap-1.5 px-2 pt-1">
      <Input
        aria-label={label}
        value={text}
        maxLength={300}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            add();
          }
        }}
        placeholder={placeholder}
        className="h-8 rounded-[9px] border-[1.5px] border-input bg-card text-[12.5px] shadow-none focus-visible:border-ring focus-visible:ring-0"
      />
      <button
        type="button"
        onClick={add}
        disabled={!text.trim()}
        aria-label={label}
        className="flex size-8 shrink-0 items-center justify-center rounded-[9px] bg-muted outline-none hover:bg-oat focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
      >
        <Plus className="size-4" />
      </button>
    </div>
  );
}

function originOf(url: string): string {
  try {
    return new URL(url).origin;
  } catch {
    return "";
  }
}

type Draft = PlanReviewBody & { answersById: Record<string, string> };

function draftOf(plan: PlanView): Draft {
  const answersById = Object.fromEntries(plan.questions.filter((q) => q.answer).map((q) => [q.id, q.answer!]));
  return {
    answers: [],
    answersById,
    skip: plan.features.flatMap((f) => f.scenarios.filter((s) => s.skip).map((s) => s.id)),
    added: [],
    intended: [...(plan.profile?.intended ?? [])],
    audience: plan.profile?.audience ?? "",
    character: plan.profile?.character ?? "",
  };
}

/**
 * Before the run (decision, 19 Dec 2026): what Gremlin understood the app to be, for the team to
 * correct. Fixed kinds of input only: checklists, short text and yes or no. Nothing here holds a
 * run up: what is left alone takes its default.
 */
export function PlanCheck({ url, busy, onUnderstand }: { url: string; busy: boolean; onUnderstand: () => void }) {
  const queryClient = useQueryClient();
  const query = useQuery({ queryKey: ["plan"], queryFn: api.plan });
  const plan = query.data?.plan ?? null;
  const forThisApp = Boolean(plan && plan.features.length && (!plan.origin || plan.origin === originOf(url)));
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (plan && open && !draft) setDraft(draftOf(plan));
    if (!open) setDraft(null);
  }, [plan, open, draft]);

  const counts = useMemo(() => {
    if (!plan) return null;
    const flows = plan.features.flatMap((f) => f.scenarios);
    return {
      features: plan.features.length,
      flows: flows.length,
      left: flows.filter((s) => s.skip).length,
      open: plan.questions.filter((q) => !q.answer).length,
    };
  }, [plan]);

  if (query.isLoading) return null;
  if (query.data?.errors.length) {
    return <p className="text-[12.5px] text-destructive">{query.data.errors.join("; ")}</p>;
  }

  if (!forThisApp || !plan || !counts) {
    return (
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 rounded-[12px] border-[1.5px] border-dashed border-border px-3 py-2.5">
        <span className="text-[12.5px] leading-snug text-muted-foreground">
          {plan?.features.length ? `The saved plan is for ${plan.origin}, not this address.` : "No plan for this app yet."} Gremlin can map it first, without testing, so you can check what
          it will try.
        </span>
        <button type="button" onClick={onUnderstand} disabled={busy || !url} className="rounded-[9px] bg-muted px-3 py-1.5 text-[12.5px] font-semibold outline-none hover:bg-oat focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60">
          Map it first
        </button>
      </div>
    );
  }

  const set = (patch: Partial<Draft>) => setDraft((d) => (d ? { ...d, ...patch } : d));

  const save = async () => {
    if (!draft) return;
    setSaving(true);
    try {
      const answers = Object.entries(draft.answersById)
        .filter(([id, a]) => a.trim() && a.trim() !== (plan.questions.find((q) => q.id === id)?.answer ?? ""))
        .map(([id, answer]) => ({ id, answer: answer.trim() }));
      const r = await api.reviewPlan({ ...draft, answers });
      queryClient.setQueryData(["plan"], { plan: r.plan, errors: [], file: query.data?.file ?? "gremlin.plan.json" });
      toast.success("Plan saved", {
        description: `The next run follows it${r.declared.length ? `; ${r.declared.length} rule(s) added from your answers` : ""}.`,
      });
      setOpen(false);
    } catch (err) {
      toast.error("Could not save the plan", { description: err instanceof Error ? err.message : String(err) });
    } finally {
      setSaving(false);
    }
  };

  const m = plan.profile?.measured;
  // A plan saved before profiles were measured has none to show.
  const facts = m?.screens
    ? [
        `${m.screens} screen${m.screens === 1 ? "" : "s"}`,
        m.routing === "hash" ? "hash routes" : "page routes",
        ...(m.media.length ? [`draws with ${m.media.join(" and ")}`] : []),
        ...(m.movingParts ? ["parts change on their own"] : []),
        ...(m.signIn ? ["signs in"] : []),
        ...(m.stepMs ? [`a step takes about ${(m.stepMs / 1000).toFixed(1)} s`] : []),
      ]
    : [];
  const deliberate = draft ? [...new Set([...(plan.profile?.intentional ?? []), ...draft.intended])] : [];

  return (
    <div className="flex flex-col gap-2 rounded-[14px] bg-paper p-2.5 sm:p-3">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <span className="text-[12.5px] leading-snug text-muted-foreground">
          <span className="font-semibold text-foreground">The plan</span> · {counts.features} features, {counts.flows - counts.left} of {counts.flows} flows on
          {counts.open ? `, ${counts.open} question${counts.open === 1 ? "" : "s"} open` : ""}
          {plan.profile?.reviewed ? " · checked" : ""}
        </span>
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen((v) => !v)}
          className="rounded-[8px] px-2 py-1 text-[12.5px] font-semibold text-muted-foreground outline-none transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
        >
          {open ? "Close" : "Check the plan"}
        </button>
      </div>

      {open && draft && (
        <div className="flex flex-col gap-4 pt-1">
          <section className="flex flex-col gap-2">
            <span className="annotation">What it is</span>
            {plan.app && <p className="text-[13px] leading-snug">{plan.app}</p>}
            {facts.length > 0 && (
              <p className="flex flex-wrap gap-1.5" title="Measured while Gremlin mapped the app">
                {facts.map((f) => (
                  <span key={f} className="rounded-[7px] border-[1.5px] border-border px-1.5 py-0.5 text-[11.5px] text-muted-foreground">
                    {f}
                  </span>
                ))}
              </p>
            )}
            <div className="grid gap-1.5 sm:grid-cols-2">
              <label className="flex flex-col gap-0.5">
                <span className="text-[11.5px] text-muted-foreground">Who it is for</span>
                <Input value={draft.audience} maxLength={160} onChange={(e) => set({ audience: e.target.value })} className="h-8 rounded-[9px] border-[1.5px] border-input bg-card text-[12.5px] shadow-none focus-visible:border-ring focus-visible:ring-0" />
              </label>
              <label className="flex flex-col gap-0.5">
                <span className="text-[11.5px] text-muted-foreground">What it is meant to be like</span>
                <Input value={draft.character} maxLength={240} onChange={(e) => set({ character: e.target.value })} className="h-8 rounded-[9px] border-[1.5px] border-input bg-card text-[12.5px] shadow-none focus-visible:border-ring focus-visible:ring-0" />
              </label>
            </div>
          </section>

          <section className="flex flex-col gap-1">
            <span className="annotation">Meant to be that way</span>
            <p className="px-0.5 text-[12px] leading-snug text-muted-foreground">Ticked items are design choices: still listed, not counted as bugs.</p>
            {deliberate.map((x) => (
              <CheckRow key={x} on={draft.intended.includes(x)} onChange={(on) => set({ intended: on ? [...draft.intended, x] : draft.intended.filter((y) => y !== x) })}>
                {x}
              </CheckRow>
            ))}
            {draft.intended.length < 8 && (
              <AddLine label="Add something meant to be that way" placeholder="Faint text in the hero is on purpose" onAdd={(t) => set({ intended: [...new Set([...draft.intended, t])] })} />
            )}
          </section>

          <section className="flex flex-col gap-2">
            <span className="annotation">Flows to try</span>
            {plan.features.map((f) => {
              const added = draft.added.filter((a) => a.feature === f.id);
              return (
                <div key={f.id} className="rounded-[12px] border-[1.5px] border-border bg-card py-1.5">
                  <div className="px-2.5 pb-0.5 text-[13px] font-semibold">{f.name}</div>
                  {f.scenarios.map((s) => (
                    <CheckRow
                      key={s.id}
                      on={!draft.skip.includes(s.id)}
                      onChange={(on) => set({ skip: on ? draft.skip.filter((id) => id !== s.id) : [...draft.skip, s.id] })}
                      note={s.byTeam ? "yours" : KIND[s.kind]}
                    >
                      <span title={`${s.goal} Success: ${s.success}`}>{s.title}</span>
                    </CheckRow>
                  ))}
                  {added.map((a) => (
                    <div key={a.title} className="flex items-start gap-2.5 px-2 py-1.5 text-[13px] leading-snug">
                      <Tick on />
                      <span className="min-w-0 flex-1">{a.title}</span>
                      <button
                        type="button"
                        aria-label={`Remove ${a.title}`}
                        onClick={() => set({ added: draft.added.filter((x) => x !== a) })}
                        className="rounded-[6px] p-0.5 text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        <X className="size-3.5" />
                      </button>
                    </div>
                  ))}
                  {f.scenarios.filter((s) => s.byTeam).length + added.length < 4 && (
                    <AddLine
                      label={`Add a flow to ${f.name}`}
                      placeholder={`Add a flow, for example: apply a coupon, then remove it`}
                      onAdd={(t) => set({ added: [...draft.added, { feature: f.id, title: t }] })}
                    />
                  )}
                </div>
              );
            })}
          </section>

          {plan.questions.length > 0 && (
            <section className="flex flex-col gap-2">
              <span className="annotation">Questions</span>
              {plan.questions.map((q) => {
                const answer = draft.answersById[q.id] ?? "";
                const setAnswer = (a: string) => set({ answersById: { ...draft.answersById, [q.id]: a } });
                return (
                  <div key={q.id} className="flex flex-col gap-1.5 rounded-[12px] border-[1.5px] border-border bg-card p-2.5">
                    <span className="text-[13px] leading-snug font-semibold">{q.question}</span>
                    {q.why && <span className="text-[12px] leading-snug text-muted-foreground">{q.why}</span>}
                    <div className="flex items-center gap-1.5">
                      <div role="group" aria-label="Yes or no" className="segmented grid shrink-0 grid-cols-2">
                        {["yes", "no"].map((v) => (
                          <button
                            key={v}
                            type="button"
                            aria-pressed={answer.toLowerCase() === v}
                            onClick={() => setAnswer(v)}
                            className="h-8 rounded-[9px] px-3 text-[12.5px] capitalize outline-none focus-visible:ring-2 focus-visible:ring-ring"
                          >
                            {v}
                          </button>
                        ))}
                      </div>
                      <Input
                        aria-label={`Answer: ${q.question}`}
                        value={answer.toLowerCase() === "yes" || answer.toLowerCase() === "no" ? "" : answer}
                        maxLength={500}
                        onChange={(e) => setAnswer(e.target.value)}
                        placeholder={`Or in your words. Assumed: ${q.default}`}
                        className="h-8 rounded-[9px] border-[1.5px] border-input bg-card text-[12.5px] shadow-none focus-visible:border-ring focus-visible:ring-0"
                      />
                    </div>
                    {q.claim && <span className="text-[11.5px] leading-snug text-muted-foreground">Yes adds a rule Gremlin checks on {q.claim.page}: {q.claim.claim}</span>}
                  </div>
                );
              })}
            </section>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[12px] text-muted-foreground">Runs never wait for this: what you leave alone takes its default.</span>
            <button
              type="button"
              onClick={() => void save()}
              disabled={saving}
              className="flex h-9 items-center gap-2 rounded-[10px] bg-foreground px-3.5 text-[13px] font-semibold text-background outline-none transition-[filter] hover:brightness-110 focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60"
            >
              {saving && <Loader2 className="size-3.5 animate-spin" />}
              Save the plan
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
