import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { Finding, Signal } from "@gremlin/core";
import { SourceIndex, attachBriefs, labelText, stackFrames } from "./brief.js";
import { StepLog } from "./steps.js";

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

function project(files: Record<string, string>): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "gremlin-brief-"));
  dirs.push(root);
  for (const [rel, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.writeFileSync(path.join(root, rel), text);
  }
  return root;
}

describe("suspect files", () => {
  it("reads stack frames and maps served paths to project files, skipping libraries", () => {
    const stack = "TypeError: Cannot read properties of undefined (reading 'price')\n" +
      "    at ProductDialog (http://localhost:5173/src/components/ProductDialog.tsx?t=1700:42:17)\n" +
      "    at renderWithHooks (http://localhost:5173/node_modules/.vite/deps/react-dom.js?v=1:11:1)";
    expect(stackFrames(stack)).toEqual([
      { path: "/src/components/ProductDialog.tsx", line: 42 },
      { path: "/node_modules/.vite/deps/react-dom.js", line: 11 },
    ]);
    const root = project({ "src/components/ProductDialog.tsx": "export {}", "node_modules/x/index.js": "", "dist/app.js": "" });
    const index = new SourceIndex(root);
    expect(index.fileFor("/src/components/ProductDialog.tsx")).toBe("src/components/ProductDialog.tsx");
    expect(index.fileFor("/node_modules/.vite/deps/react-dom.js")).toBeNull();
    expect(index.list()).toEqual(["src/components/ProductDialog.tsx"]);
    expect(labelText('Click "Apply coupon"')).toBe("Apply coupon");
  });

  it("gives an exception the stack's file and line, a dead control the file with its label, and each a labelled guess", () => {
    const root = project({
      "src/App.tsx": "import { Cart } from './Cart';\n",
      "src/Cart.tsx": "export function Cart() {\n  return <button onClick={noop}>Apply coupon</button>;\n}\n",
      "src/Dialog.tsx": "line1\nline2\n",
      "src/server/api.ts": "app.post('/api/orders', handler)\n",
    });
    const steps = new StepLog();
    const base = { durationMs: 1, settleMs: 1, interactionMs: null, signals: [], surfaceId: "s1", afterSurfaceId: "s1" };
    steps.add({ ...base, stepId: "st_1", action: { id: "a", kind: "click", label: 'Click "Apply coupon"', risk: "safe", payload: {} } });
    steps.add({ ...base, stepId: "st_2", action: { id: "b", kind: "click", label: 'Click "Aurora Lamp"', risk: "safe", payload: {} } });
    steps.add({ ...base, stepId: "st_3", action: { id: "c", kind: "click", label: 'Click "Place order"', risk: "safe", payload: {} } });
    const sig = (id: string, detector: string, data: unknown, message = "m"): Signal => ({ id, detector, category: "error", weight: 0.8, message, data, stepId: "", at: 0 });
    const signals = [
      sig("g1", "control.dead", null),
      sig("g2", "js.exception", { stack: "TypeError: x\n    at open (http://127.0.0.1:5173/src/Dialog.tsx:2:3)" }, "Uncaught exception: TypeError: x"),
      sig("g3", "net.5xx", { method: "POST", url: "http://127.0.0.1:5173/api/orders/12", status: 500 }),
    ];
    const finding = (id: string, stepId: string, signalId: string, detector: string) =>
      ({ id, stepIds: [stepId], signalIds: [signalId], detectors: [detector], actual: "", repro: null }) as unknown as Finding;
    const findings = [finding("GR-1", "st_1", "g1", "control.dead"), finding("GR-2", "st_2", "g2", "js.exception"), finding("GR-3", "st_3", "g3", "net.5xx")];
    attachBriefs(findings, { projectRoot: root, steps, signals });

    expect(findings[0]!.suspects).toEqual([{ file: "src/Cart.tsx", line: 2, why: 'contains the control\'s label "Apply coupon"' }]);
    expect(findings[0]!.hypothesis).toMatch(/"Apply coupon" has no working handler/);
    expect(findings[1]!.suspects![0]).toMatchObject({ file: "src/Dialog.tsx", line: 2 });
    expect(findings[1]!.hypothesis).toMatch(/throws \("TypeError: x"\) at src\/Dialog.tsx:2/);
    expect(findings[2]!.suspects![0]).toMatchObject({ file: "src/server/api.ts", why: "handles or calls /api/orders" });
    expect(findings[2]!.hypothesis).toMatch(/POST \/api\/orders\/12/);
  });
});
