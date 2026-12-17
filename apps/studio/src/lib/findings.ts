import type { FindingView } from "@/types";

/** Severity chip colours: clay for the two that need action now, oat and line below. */
export function severityClass(severity: string): string {
  switch (severity) {
    case "critical":
      return "border-transparent bg-destructive text-destructive-foreground";
    case "high":
      return "border-destructive/40 bg-destructive/10 text-destructive";
    case "medium":
      return "border-transparent bg-oat text-foreground";
    default:
      return "border-input text-muted-foreground";
  }
}

export function statusLabel(f: FindingView): string {
  if (f.verdict) {
    if (f.verdict.decision === "bug") return "Stamped bug";
    if (f.verdict.decision === "not-a-bug") return "Cleared";
    if (f.verdict.decision === "duplicate") return "Duplicate";
    return "Needs info";
  }
  switch (f.status) {
    case "confirmed":
      return "Confirmed";
    case "flaky":
      return "Flaky";
    case "not-reproduced":
      return "Not reproduced";
    default:
      return "Unverified";
  }
}

/** Plain names for detector ids, as a person would say them. */
const SIGNAL_NAMES: Record<string, string> = {
  "a11y.violation": "Accessibility issue",
  "console.error": "Console error",
  "js.exception": "Script error",
  "layout.broken-image": "Broken image",
  "layout.clipped-text": "Clipped text",
  "layout.overflow-x": "Sideways overflow",
  "layout.overlap": "Overlapping elements",
  "layout.small-target": "Tap target too small",
  "nav.404": "Page not found",
  "nav.back-broken": "Back button broken",
  "nav.blank": "Blank page",
  "nav.mission-stuck": "Journey got stuck",
  "nav.stuck-loading": "Stuck loading",
  "net.4xx": "Request rejected",
  "net.5xx": "Server error",
  "net.failed": "Request failed",
  "net.slow": "Slow request",
  "perf.layout-shift": "Layout shift",
  "perf.long-task": "Long task",
  "perf.slow-interaction": "Slow response",
  "soak.dom": "Page keeps growing",
  "soak.heap": "Memory keeps growing",
  "soak.latency": "Slows down over time",
  "soak.listeners": "Listeners pile up",
  "spec.contract": "Rule broken",
  "spec.js": "Rule broken",
  "spec.persists": "Change did not stick",
};

export function signalName(detector: string): string {
  if (SIGNAL_NAMES[detector]) return SIGNAL_NAMES[detector];
  const last = detector.split(".").pop() ?? detector;
  const words = last.replace(/[-_]/g, " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** The family of a detector: the part before the dot (layout, perf, net, ...). */
export function signalFamily(detector: string): string {
  return detector.split(".")[0] ?? "other";
}
