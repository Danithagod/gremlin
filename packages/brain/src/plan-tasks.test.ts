import { describe, expect, it } from "vitest";
import { planAppSchema } from "./plan-tasks.js";

const scenario = (n: number) => ({ title: `Scenario ${n}`, goal: "Do it", success: "It is done", kind: "Edge", risk: "HIGH" });
const feature = (n: number) => ({ id: `Feature ${n}`, name: `Feature ${n}`, pages: ["/"], scenarios: [1, 2, 3, 4, 5, 6].map(scenario) });

describe("reading the model's plan", () => {
  it("cuts what is too long and drops what is malformed instead of rejecting the plan", () => {
    const plan = planAppSchema.parse({
      app: "A".repeat(450),
      features: [{ name: "No pages, no id" }, ...[1, 2, 3, 4, 5, 6, 7, 8, 9].map(feature)],
      questions: [
        { id: "q1", question: "Is there a limit?", default: "no", claim: { page: "/", claim: "" } },
        { question: "" },
        ...[2, 3, 4, 5, 6].map((n) => ({ id: `q${n}`, question: `Question ${n}?`, default: "yes", why: "W".repeat(300) })),
      ],
    });
    expect(plan.app).toHaveLength(400);
    expect(plan.features.map((f) => f.id)).toEqual([1, 2, 3, 4, 5, 6, 7, 8].map((n) => `feature-${n}`));
    expect(plan.features[0]!.scenarios).toHaveLength(4);
    expect(plan.features[0]!.scenarios[0]).toMatchObject({ kind: "edge", risk: "high" });
    expect(plan.questions.map((q) => q.id)).toEqual(["q1", "q2", "q3", "q4", "q5"]);
    // An empty claim is dropped, not the question.
    expect(plan.questions[0]!.claim).toBeUndefined();
    expect(plan.questions[1]!.why).toHaveLength(240);
  });

  it("still rejects an answer with no app description or no list of features", () => {
    expect(planAppSchema.safeParse({ app: "", features: [] }).success).toBe(false);
    expect(planAppSchema.safeParse({ app: "A shop" }).success).toBe(false);
  });
});
