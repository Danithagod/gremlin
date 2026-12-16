/** Per-surface judgement. The target remains the authority on which controls exist. */
import { classifyActionsTask, formFillTask, labelSurfaceTask, type Brain, type FormFillInput } from "@gremlin/brain";
import type { Action, Risk, Surface } from "@gremlin/core";

type Field = FormFillInput["fields"][number];
type Suggestion = { risk: Risk; interest: number };
export interface Guidance {
  label: string;
  choices: Map<string, Suggestion>;
  values: Map<string, string>;
}

function fieldFor(action: Action): Field | undefined {
  if (action.kind !== "fill" || action.risk !== "safe") return;
  const field = (action.payload as { field?: Field } | null)?.field;
  if (!field?.name || /password|secret|token|api key|credit card|passcode|security code/i.test(field.name)) return;
  // Text, search and number fields; dates and URL destinations keep the target's defaults.
  const type = field.inputType || "text";
  const text = field.role === "textbox" && ["text", "email", "tel", "textarea"].includes(type);
  const search = field.role === "searchbox" || type === "search";
  const number = field.role === "spinbutton" || type === "number";
  if (!text && !search && !number) return;
  return { ...field, required: Boolean(field.required) };
}

export async function guideSurface(
  surface: Surface, actions: Action[], brain: Brain | undefined, deadlineAt: number,
): Promise<Guidance> {
  const fallback = (surface.payload as { title?: string } | null)?.title || surface.label || surface.id;
  const advice: Guidance = { label: fallback, choices: new Map(), values: new Map() };
  if (!brain || brain.budget().off || Date.now() >= deadlineAt) return advice;
  const unknown = actions.filter((a) => a.risk === "unknown");
  const fields = actions.map(fieldFor).filter((f): f is Field => Boolean(f));
  const [label, classifications, fills] = await Promise.all([
    brain.run({ ...labelSurfaceTask(surface.summary, fallback), deadlineAt }),
    unknown.length ? brain.run({ ...classifyActionsTask({
      surfaceSummary: surface.summary,
      actions: unknown.map(({ id, label }) => ({ id, label, hasName: false })),
    }), deadlineAt }) : undefined,
    fields.length ? brain.run({ ...formFillTask({ fields, screen: surface.summary.slice(0, 2500) }), deadlineAt }) : undefined,
  ]);
  advice.label = label.value.label.trim() || fallback;
  if (classifications?.ok) {
    for (const item of classifications.value.actions) {
      if (unknown.some((action) => action.id === item.id)) advice.choices.set(item.id, item);
    }
  }
  if (fills?.ok) {
    for (const action of actions) {
      const field = fieldFor(action);
      if (!field) continue;
      const value = fills.value.values[field.name];
      if (typeof value !== "string" || !value.trim() || value.length > 200 || /[<>\r\n]/.test(value)) continue;
      if (field.inputType === "email" && !/^[^@\s]+@example\.com$/i.test(value)) continue;
      if (field.inputType === "tel" && !/^[+\d ()-]+$/.test(value)) continue;
      if ((field.role === "spinbutton" || field.inputType === "number") && !/^-?\d+(\.\d+)?$/.test(value.trim())) continue;
      advice.values.set(action.id, value);
    }
  }
  return advice;
}

/**
 * The guided actions for one candidate. A number field keeps the target's boundary value
 * (where zero and off-by-one bugs live) and gains the model's realistic value as a second
 * action; other fields take the model's value instead of the default.
 */
export function guidedActions(action: Action, advice: Guidance): Action[] {
  const guided = guidedAction(action, advice);
  const field = fieldFor(action);
  const numeric = field && (field.role === "spinbutton" || field.inputType === "number");
  if (!numeric || guided === action || guided.label === action.label) return [guided];
  const original = (action.payload as { value?: string } | null)?.value;
  if (original === (guided.payload as { value?: string }).value) return [guided];
  return [{ ...action, risk: guided.risk }, { ...guided, id: `${action.id}~v` }];
}

export function guidedAction(action: Action, advice: Guidance): Action {
  const risk = action.risk === "unknown" ? advice.choices.get(action.id)?.risk ?? "unknown" : action.risk;
  const value = advice.values.get(action.id);
  const field = fieldFor(action);
  if (value && field) {
    return { ...action, risk, label: `Fill "${field.name}" with ${value}`, payload: { ...(action.payload as object), value } };
  }
  return { ...action, risk };
}
