import type { SVGProps } from "react";
import { cn } from "@/lib/utils";

/**
 * Studio icons, drawn to the natural-neutral rules: a 24 grid, 2px round strokes in the
 * current colour, and at most one shape filled with oat. Original drawings.
 */
type Name =
  | "live" | "map" | "ledger" | "bug" | "review" | "cleared" | "report" | "recorder" | "pause"
  | "eye" | "stop" | "export" | "back" | "sun" | "moon" | "replay" | "close" | "step" | "launch"
  | "flag" | "chaos" | "shield" | "arrow" | "design";

const PATHS: Record<Name, { fill?: string; d: string }> = {
  live: { fill: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z", d: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM10 8.5l5 3.5-5 3.5z" },
  map: { fill: "M9 4L3.5 6v14L9 18z", d: "M9 4L3.5 6v14L9 18l6 2 5.5-2V4L15 6zM9 4v14M15 6v14" },
  ledger: { d: "M5 20v-8M10 20V6M15 20v-9M20 20V9" },
  bug: { fill: "M12 7.5c3 0 5 2.4 5 6s-2.2 6-5 6-5-2.4-5-6 2-6 5-6z", d: "M12 7.5c3 0 5 2.4 5 6s-2.2 6-5 6-5-2.4-5-6 2-6 5-6zM9.5 8 8 5.5M14.5 8 16 5.5M7 12H4M20 12h-3M7.4 16.5 5 18.5M16.6 16.5l2.4 2M12 10v8" },
  review: { fill: "M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z", d: "M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12zM12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z" },
  cleared: { fill: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z", d: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM8 12.5l2.7 2.7L16 9.5" },
  report: { fill: "M6 3h8l4 4v14H6z", d: "M6 3h8l4 4v14H6zM14 3v4h4M9 12h6M9 16h4" },
  recorder: { d: "M4 18h16M6 15v-3M10 15V7M14 15v-5M18 15V9" },
  pause: { d: "M9 6v12M15 6v12" },
  eye: { fill: "M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z", d: "M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12zM12 10a2 2 0 1 0 0 4 2 2 0 0 0 0-4z" },
  stop: { fill: "M7 7h10v10H7z", d: "M7 7h10v10H7z" },
  export: { d: "M12 4v11M7.5 8.5 12 4l4.5 4.5M5 14v5h14v-5" },
  back: { d: "M15 6l-6 6 6 6" },
  sun: { fill: "M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8z", d: "M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4" },
  moon: { fill: "M19.5 14.5A8 8 0 0 1 9.5 4.5a8 8 0 1 0 10 10z", d: "M19.5 14.5A8 8 0 0 1 9.5 4.5a8 8 0 1 0 10 10z" },
  replay: { d: "M4.5 12a7.5 7.5 0 1 0 2.2-5.3M4.5 4.5v4h4" },
  close: { d: "M6 6l12 12M18 6 6 18" },
  step: { fill: "M4 5h16v11H4z", d: "M4 5h16v11H4zM9 20h6M12 16v4" },
  flag: { fill: "M6 4h11l-2.5 3.5L17 11H6z", d: "M6 21V4h11l-2.5 3.5L17 11H6" },
  chaos: { fill: "M13 2.5 5.5 13H11l-1 8.5L18.5 10H13z", d: "M13 2.5 5.5 13H11l-1 8.5L18.5 10H13z" },
  shield: { fill: "M12 3 4.5 6v5.5c0 4.5 3.2 8 7.5 9.5 4.3-1.5 7.5-5 7.5-9.5V6z", d: "M12 3 4.5 6v5.5c0 4.5 3.2 8 7.5 9.5 4.3-1.5 7.5-5 7.5-9.5V6zM12 8v5M12 16v.01" },
  arrow: { d: "M7 17 17 7M9 7h8v8" },
  design: { fill: "M3.5 15.5 15.5 3.5l5 5-12 12z", d: "M3.5 15.5 15.5 3.5l5 5-12 12zM7 12l2 2M10 9l3 3M13 6l2 2" },
  launch: { fill: "M12 3c3 2.5 4.5 5.8 4.5 9.5L12 17l-4.5-4.5C7.5 8.8 9 5.5 12 3z", d: "M12 3c3 2.5 4.5 5.8 4.5 9.5L12 17l-4.5-4.5C7.5 8.8 9 5.5 12 3zM7.5 12.5 5 15l2.5 1M16.5 12.5 19 15l-2.5 1M12 9.5v.01M10.5 19.5 12 21l1.5-1.5" },
};

export function Icon({ name, className, ...rest }: { name: Name } & SVGProps<SVGSVGElement>) {
  const p = PATHS[name];
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round"
      aria-hidden="true" className={cn("size-[18px] shrink-0", className)} {...rest}>
      {p.fill && <path d={p.fill} fill="var(--oat)" stroke="none" />}
      <path d={p.d} />
    </svg>
  );
}
