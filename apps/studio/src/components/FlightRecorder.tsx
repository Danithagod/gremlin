import { useEffect, useMemo, useRef, useState } from "react";
import type { FindingView, MetricSample, SignalView, StepView } from "@/types";
import { cn } from "@/lib/utils";

interface Props {
  steps: StepView[];
  signals: SignalView[];
  findings: FindingView[];
  samples: MetricSample[];
  onFinding: (id: string) => void;
  selected: number; // selected step index, -1 = latest
  onSelect: (index: number) => void;
  emptyText?: string;
}

/** Each step is 10 units wide in the bar chart; bars are 7 wide, leaving a gap. */
const UNIT = 10;

function fmtMs(ms: number): string {
  return ms >= 1000 ? `${(ms / 1000).toFixed(ms >= 10_000 ? 0 : 1)} s` : `${Math.round(ms)} ms`;
}

/**
 * The flight recorder: the whole run as candles, one per step. A candle's height is how long
 * the step took; its lighter base is the wait for the page to settle, its darker top the
 * action itself. Clay candles raised signals. Findings hang below as tags; drag across the
 * candles to scrub. Only the bars are SVG (they stretch to fit); all text is HTML in the
 * interface font, so it never distorts.
 */
/** A finding's tag on the recorder: its number without the GR- prefix or leading zeros (GR-007 → 7). */
const tagText = (id: string) => id.replace(/^GR-0*(?=\d)/, "");

export function FlightRecorder({ steps, signals, findings, samples, onFinding, selected, onSelect, emptyText }: Props) {
  const [hover, setHover] = useState<number | null>(null);
  const area = useRef<HTMLDivElement>(null);
  const tagRow = useRef<HTMLDivElement>(null);
  const [rowW, setRowW] = useState(0);
  // Tag spacing is measured in pixels, so tags stay apart on narrow screens too.
  useEffect(() => {
    const el = tagRow.current;
    if (!el) return;
    const measure = () => setRowW(el.clientWidth);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [steps.length]);
  const n = Math.max(steps.length, 1);
  const W = n * UNIT;

  const { cap, flagged } = useMemo(() => {
    // Scale to the 95th percentile so one very slow step does not flatten all the others.
    const sorted = steps.map((s) => s.durationMs).sort((a, b) => a - b);
    const p95 = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))] ?? 0;
    const flagged = new Set(signals.map((s) => s.stepId));
    return { cap: Math.max(200, p95), flagged };
  }, [steps, signals]);

  const traces = useMemo(() => {
    // Each soak loop drawn on its own, so a reset never shows as a sudden drop.
    const out: { id: string; color: string; points: string; label: string }[] = [];
    for (const loop of new Set(samples.map((s) => s.loopId))) {
      const series = samples.filter((s) => s.loopId === loop && s.stepIndex >= 0);
      if (series.length < 2 || series[0].stepIndex === series.at(-1)?.stepIndex) continue;
      for (const [field, label, color] of [["heapMB", "Heap", "var(--blueprint)"], ["domNodes", "DOM nodes", "var(--warning)"]] as const) {
        const values = series.map((s) => s.metrics[field]);
        if (!values.every(Number.isFinite)) continue;
        const peak = Math.max(1, ...values);
        const points = series.map((sample, i) => `${sample.stepIndex * UNIT + UNIT / 2},${100 - (92 * values[i]) / peak}`).join(" ");
        out.push({ id: loop + field, label: `${loop} · ${label} · peak ${peak}`, color, points });
      }
    }
    return out;
  }, [samples]);

  // Finding tags on one row, nudged right so they never overlap. Positions are in pixels
  // inside a row that scrolls sideways when the tags no longer fit (narrow screens).
  const tags = useMemo(() => {
    const width = rowW || 600;
    const at = (f: FindingView) => {
      const idx = f.stepIds.map((id) => steps.findIndex((s) => s.stepId === id)).find((i) => i >= 0) ?? steps.length - 1;
      return ((idx + 0.5) / n) * 100;
    };
    const ordered = findings.map((f) => ({ f, left: at(f) })).sort((a, b) => a.left - b.left);
    const maxDigits = Math.max(1, ...findings.map((f) => tagText(f.id).length));
    const tagW = 12 + maxDigits * 6.6;
    const gapPx = tagW + 3;
    // Left to right, each tag at its step but never on the one before; then right to left, so
    // the last tags stay inside the row instead of running past its edge (21 Dec 2026).
    let last = -Infinity;
    const placed = ordered.map(({ f, left }) => {
      const px = Math.max(tagW / 2, (left / 100) * width, last + gapPx);
      last = px;
      return { f, left: px };
    });
    let next = width - tagW / 2 - 1;
    for (let i = placed.length - 1; i >= 0; i--) {
      placed[i]!.left = Math.min(placed[i]!.left, next);
      next = placed[i]!.left - gapPx;
    }
    // Only when they cannot all fit does the row scroll.
    const fits = !placed.length || placed[0]!.left >= tagW / 2;
    if (!fits) {
      let prev = -Infinity;
      for (const p of placed) prev = p.left = Math.max(tagW / 2, prev + gapPx);
    }
    const maxPx = placed.reduce((m, p) => Math.max(m, p.left), 0);
    return { placed, innerW: fits ? width : Math.max(width, maxPx + tagW / 2 + 2) };
  }, [findings, steps, n, rowW]);

  const sel = selected < 0 || selected >= steps.length ? steps.length - 1 : selected;
  const shown = hover ?? sel;
  const shownStep = steps[shown];

  const indexAt = (clientX: number) => {
    const rect = area.current?.getBoundingClientRect();
    if (!rect || !steps.length) return null;
    return Math.max(0, Math.min(steps.length - 1, Math.floor(((clientX - rect.left) / rect.width) * n)));
  };

  if (steps.length === 0) {
    return (
      <div className="flex h-full items-center justify-center gap-3 px-6 text-center text-[13px] text-muted-foreground">
        <span className="size-2 shrink-0 animate-pulse rounded-full bg-primer" />
        {emptyText ?? "The recorder fills in as the gremlin acts. Every candle is one step."}
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col px-3 pt-2 pb-1.5 select-none">
      {/* One line of text, in the interface font: the scale, and the step under the playhead. */}
      <div className="flex h-4 items-center gap-3 text-[11.5px] leading-none text-muted-foreground tabular-nums">
        <span className="shrink-0 whitespace-nowrap">
          <span className="hidden sm:inline">Step time · </span>tallest <span className="text-foreground/80">{fmtMs(cap)}</span>
        </span>
        {traces.length > 0 && (
          <span className="hidden shrink-0 items-center gap-3 whitespace-nowrap md:inline-flex">
            <span className="inline-flex items-center gap-1"><span className="h-0.5 w-3 rounded bg-[var(--blueprint)]" /> heap</span>
            <span className="inline-flex items-center gap-1"><span className="h-0.5 w-3 rounded bg-warning" /> DOM nodes</span>
          </span>
        )}
        {shownStep && (
          <span className="ml-auto min-w-0 truncate whitespace-nowrap">
            <span className="font-semibold text-foreground">Step {shown + 1}</span>
            <span> of {steps.length} · </span>
            <span className="text-foreground/80">{shownStep.actionLabel}</span>
            <span> · {fmtMs(shownStep.durationMs)}</span>
          </span>
        )}
      </div>

      <div
        ref={area}
        role="slider"
        tabIndex={0}
        aria-label="Flight recorder"
        aria-valuemin={1}
        aria-valuemax={steps.length}
        aria-valuenow={sel + 1}
        aria-valuetext={`Step ${sel + 1} of ${steps.length}`}
        className="relative mt-1.5 min-h-0 flex-1 cursor-crosshair touch-none rounded-[8px] outline-none focus-visible:ring-2 focus-visible:ring-ring"
        onPointerDown={(e) => {
          const i = indexAt(e.clientX);
          if (i != null) onSelect(i);
        }}
        onPointerMove={(e) => {
          const i = indexAt(e.clientX);
          setHover(i);
          if (e.buttons === 1 && i != null) onSelect(i);
        }}
        onPointerLeave={() => setHover(null)}
        onKeyDown={(e) => {
          if (e.key === "Home") onSelect(0);
          else if (e.key === "End") onSelect(steps.length - 1);
          else return;
          e.preventDefault();
        }}
      >
        <svg viewBox={`0 0 ${W} 100`} preserveAspectRatio="none" className="absolute inset-0 size-full" aria-hidden>
          <line x1={0} x2={W} y1={100} y2={100} stroke="var(--border)" strokeWidth={1} vectorEffect="non-scaling-stroke" />
          {steps.map((s, i) => {
            const total = Math.max(6, (Math.min(s.durationMs, cap) / cap) * 96);
            const settle = Math.min(total, (Math.min(s.settleMs, s.durationMs) / Math.max(s.durationMs, 1)) * total);
            const bad = flagged.has(s.stepId);
            const isSel = i === sel;
            const isHover = i === hover;
            const top = isSel ? "var(--foreground)" : bad ? "var(--destructive)" : "var(--stone)";
            const x = i * UNIT + 1.5;
            return (
              <g key={s.stepId} opacity={hover != null && !isHover && !isSel ? 0.75 : 1}>
                <title>{`Step ${i + 1}: ${s.actionLabel} · ${fmtMs(s.durationMs)} (settle ${fmtMs(s.settleMs)})`}</title>
                <rect x={x} width={UNIT - 3} y={100 - total} height={total - settle} fill={top} fillOpacity={isSel || bad ? 1 : 0.75} />
                <rect x={x} width={UNIT - 3} y={100 - settle} height={settle} fill={top} fillOpacity={isSel ? 0.45 : 0.28} />
              </g>
            );
          })}
          {traces.map((t) => (
            <polyline key={t.id} fill="none" stroke={t.color} strokeWidth={1.6} vectorEffect="non-scaling-stroke" points={t.points}>
              <title>{t.label}</title>
            </polyline>
          ))}
        </svg>
        {/* Playhead */}
        <span
          aria-hidden
          className="pointer-events-none absolute -top-1 -bottom-0.5 w-0.5 -translate-x-1/2 rounded-full bg-foreground transition-[left] duration-100"
          style={{ left: `${((sel + 0.5) / n) * 100}%` }}
        />
      </div>

      {/* Findings hang below, as small tags; click one to open it. */}
      <div ref={tagRow} className="relative mt-1 h-[18px] overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        <div className="relative h-[18px]" style={{ width: tags.innerW }}>
          {tags.placed.map(({ f, left }) => {
            const cleared = f.verdict?.decision === "not-a-bug";
            const confirmed = f.verdict?.decision === "bug" || f.status === "confirmed";
            const dead = f.status === "not-reproduced";
            return (
              <button
                key={f.id}
                type="button"
                title={`${f.id} · ${f.title}`}
                onClick={() => onFinding(f.id)}
                className={cn(
                  "absolute top-0 h-[18px] -translate-x-1/2 rounded-[6px] px-1.5 text-[10.5px] leading-[18px] font-bold tabular-nums outline-none transition-transform hover:-translate-y-px focus-visible:ring-2 focus-visible:ring-ring",
                  confirmed ? "bg-destructive text-destructive-foreground" : cleared ? "bg-primer text-[#2a2826]" : dead ? "bg-muted text-muted-foreground" : "bg-oat text-foreground",
                )}
                style={{ left }}
              >
                {tagText(f.id)}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
