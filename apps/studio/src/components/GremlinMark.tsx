import { cn } from "@/lib/utils";

interface Props {
  className?: string;
  /** tile: ink disc · inverse: paper disc · bare: the ring alone, in currentColor */
  variant?: "tile" | "inverse" | "bare";
  /** sleep: the ring stops short and the sage core dims (empty and missing states) */
  mood?: "grin" | "sleep";
}

/**
 * The Gremlin mark: concentric rings, a G cut into the outer one, a sage core. It reads
 * as a target under watch, and nests the same way the Studio's radii nest.
 */
export function GremlinMark({ className, variant = "tile", mood = "grin" }: Props) {
  const disc = variant === "inverse" ? "var(--paper)" : variant === "bare" ? "none" : "var(--ink)";
  const ring = variant === "inverse" ? "var(--ink)" : variant === "bare" ? "currentColor" : "var(--paper)";
  const asleep = mood === "sleep";
  return (
    <svg viewBox="0 0 44 44" className={cn("gremlin-mark shrink-0", className)} aria-hidden="true">
      <circle cx="22" cy="22" r="21" fill={disc} />
      <path
        d={asleep ? "M31 14.5 A11 11 0 1 0 33 22" : "M31 14.5 A11 11 0 1 0 33 22 H24"}
        fill="none"
        stroke={ring}
        strokeWidth="3.4"
        strokeLinecap="round"
        strokeOpacity={asleep ? 0.55 : 1}
      />
      <circle cx="22" cy="22" r="3.4" fill="var(--primer)" opacity={asleep ? 0.5 : 1} />
    </svg>
  );
}
