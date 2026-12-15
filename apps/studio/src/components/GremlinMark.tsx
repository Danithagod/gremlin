import { cn } from "@/lib/utils";

interface Props {
  className?: string;
  /** tile: primer sticker with ink face · inverse: ink sticker with primer face · bare: face only */
  variant?: "tile" | "inverse" | "bare";
  mood?: "grin" | "sleep";
}

/**
 * The gremlin: a pointy-eared, lopsided-eyed trouble-maker in a primer-lime sticker.
 * Drawn by hand so it stays crisp at 20px in the header and at 120px in empty states.
 */
export function GremlinMark({ className, variant = "tile", mood = "grin" }: Props) {
  const inverse = variant === "inverse";
  const tile = variant !== "bare";
  const face = inverse ? "var(--primer)" : variant === "bare" ? "currentColor" : "var(--ink)";
  const cut = inverse ? "var(--ink)" : variant === "bare" ? "var(--card)" : "var(--primer)";

  return (
    <svg viewBox="0 0 64 64" className={cn("gremlin-mark shrink-0", className)} aria-hidden="true">
      {tile && (
        <>
          <rect x="2.5" y="2.5" width="59" height="59" rx="15" fill={inverse ? "var(--ink)" : "var(--primer)"} stroke="var(--ink)" strokeWidth="3" />
          <rect x="6" y="6" width="52" height="52" rx="12" fill="none" stroke={inverse ? "var(--primer)" : "var(--ink)"} strokeOpacity="0.18" strokeWidth="1.2" />
        </>
      )}

      {/* head + pointed ears */}
      <path
        d="M18.8 21.6 L10.4 6.2 L25 15.3 Q32 13.5 39 15.3 L53.6 6.2 L45.2 21.6 Q51.6 27.8 50.7 37.2 Q48.6 51.4 32 55.2 Q15.4 51.4 13.3 37.2 Q12.4 27.8 18.8 21.6 Z"
        fill={face}
      />
      {/* ear notches */}
      <path d="M15.4 11.6 L20.4 19.6 L17.1 20.8 Z" fill={cut} />
      <path d="M48.6 11.6 L43.6 19.6 L46.9 20.8 Z" fill={cut} />

      {mood === "grin" ? (
        <>
          {/* lopsided eyes */}
          <circle cx="25.6" cy="31.4" r="5.4" fill={cut} />
          <circle cx="27.3" cy="32.3" r="2.4" fill={face} />
          <circle cx="39.5" cy="30.8" r="4.2" fill={cut} />
          <circle cx="40.5" cy="31.4" r="1.8" fill={face} />
          {/* toothy grin */}
          <path
            d="M22.6 41.4 L27 45 L31.4 41.7 L35.8 45 L40 41.4 L43.4 43.1"
            fill="none"
            stroke={cut}
            strokeWidth="2.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </>
      ) : (
        <>
          <path d="M21.4 31.6 Q25.4 35.2 29.4 31.6" fill="none" stroke={cut} strokeWidth="2.4" strokeLinecap="round" />
          <path d="M36.4 31 Q39.4 34 42.4 31" fill="none" stroke={cut} strokeWidth="2.2" strokeLinecap="round" />
          <path d="M28.6 42.4 Q32 45 35.4 42.4" fill="none" stroke={cut} strokeWidth="2.2" strokeLinecap="round" />
        </>
      )}
    </svg>
  );
}
