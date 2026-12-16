import { expect, it } from "vitest";
import { classifyRisk } from "./risk.js";

const origins = ["http://127.0.0.1:4319"];
const risk = (name: string, href?: string) => classifyRisk({ name, href, allowedOrigins: origins });

it("matches the PRD denylist without treating benign 'Clear filters' as destructive", () => {
  expect(risk("Place order")).toBe("destructive");
  expect(risk("Checkout", "http://127.0.0.1:4319/checkout")).toBe("destructive");
  expect(risk("Clear all")).toBe("destructive");
  expect(risk("Remove")).toBe("destructive");
  expect(risk("Clear filters")).toBe("safe");
  expect(risk("Apply coupon")).toBe("safe");
  expect(risk("External", "https://example.invalid/")).toBe("external");
  expect(risk("")).toBe("unknown");
});
