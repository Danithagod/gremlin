import { useMemo } from "react";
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

const TAPE_PRIMER = "#c7ec4a";
const TAPE_RED = "#ff6b5e";

interface TagLayout {
  f: FindingView;
  fx: number;
  anchor: number;
  row: number;
}

/**
 * The flight recorder: the whole run on one dark tape. Every step is a tick, the primer
 * line is interaction latency, red ticks are steps that raised signals, and findings
 * hang below as parts tags.
 */
export function FlightRecorder({ steps, signals, findings, samples, onFinding, selected, onSelect, emptyText }: Props) {
  const W = 1000;
  const H = 148;
  const padL = 14;
  const padR = 14;
  const top = 18;
  const bottom = 84;
  const axisY = 97;
  const findingsY = 113;

  const n = Math.max(steps.length, 1);
  const x = (i: number) => padL + ((W - padL - padR) * (i + 0.5)) / n;

  const { maxLatency, latencyPath, errorSteps, hasLatency } = useMemo(() => {
    const latencies = steps.map((s) => s.interactionMs ?? 0);
    const maxL = Math.max(100, ...latencies);
    const path = steps
      .map((s, i) => {
        const l = s.interactionMs ?? 0;
        const y = bottom - ((bottom - top) * Math.min(l, maxL)) / maxL;
        return `${i === 0 ? "M" : "L"}${x(i).toFixed(1)},${y.toFixed(1)}`;
      })
      .join(" ");
    const err = new Set<string>();
    for (const sig of signals) err.add(sig.stepId);
    return { maxLatency: maxL, latencyPath: path, errorSteps: err, hasLatency: latencies.some((l) => l > 0) };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [steps, signals, n]);

  // Tie each displaced tag back to its actual step. Older recordings can lack a
  // matching step, so only those tags use the last position as a fallback.
  const tagLayout = useMemo<TagLayout[]>(() => {
    const baseX = (f: FindingView) => {
      const idx = f.stepIds.map((id) => steps.findIndex((s) => s.stepId === id)).find((i) => i >= 0) ?? -1;
      return idx >= 0 ? x(idx) : W - padR - 16;
    };
    const ordered = findings.map((f) => ({ f, bx: baseX(f) })).sort((a, b) => a.bx - b.bx || a.f.id.localeCompare(b.f.id));
    const placed: { x: number; row: number }[] = [];
    const out: TagLayout[] = [];
    for (const item of ordered) {
      let chosen: { x: number; row: number } | null = null;
      for (let row = 0; row < 2 && !chosen; row++) {
        for (let k = 0; k < 16; k++) {
          const cx = item.bx - k * 30;
          if (cx < padL + 13) break;
          if (!placed.some((p) => p.row === row && Math.abs(p.x - cx) < 29)) {
            chosen = { x: cx, row };
            break;
          }
        }
      }
      if (!chosen) {
        const row0 = placed.filter((p) => p.row === 0).map((p) => p.x);
        const leftMost = row0.length ? Math.min(...row0) : W - padR;
        chosen = { x: Math.max(padL + 13, leftMost - 30), row: 0 };
      }
      placed.push(chosen);
      out.push({ f: item.f, fx: chosen.x, anchor: item.bx, row: chosen.row });
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [findings, steps, n]);

  const traces = useMemo(() => {
    // Draw each loop independently so a reset never appears as a sudden drop.
    const paths: { id: string; color: string; points: string; label: string }[] = [];
    for (const loop of new Set(samples.map((s) => s.loopId))) {
      const series = samples.filter((s) => s.loopId === loop && s.stepIndex >= 0);
      if (series.length < 2 || series[0].stepIndex === series.at(-1)?.stepIndex) continue;
      for (const [field, label, color] of [["heapMB", "Heap", "#88baff"], ["domNodes", "DOM nodes", "#ffbe82"]]) {
        const values = series.map((s) => s.metrics[field]);
        if (!values.every(Number.isFinite)) continue;
        const peak = Math.max(1, ...values);
        const points = series.map((sample, i) => x(sample.stepIndex) + "," + (bottom - (bottom - top) * values[i] / peak)).join(" ");
        paths.push({ id: loop + field, label: loop + " · " + label + " · peak " + peak, color, points });
      }
    }
    return paths;
  }, [samples, n]);

  const sel = selected < 0 || selected >= steps.length ? steps.length - 1 : selected;

  const handlePointer = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!steps.length) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const rel = ((e.clientX - rect.left) / rect.width) * W;
    const i = Math.round(((rel - padL) / (W - padL - padR)) * n - 0.5);
    onSelect(Math.max(0, Math.min(steps.length - 1, i)));
  };

  if (steps.length === 0) {
    return (
      <div className="flex h-full min-h-28 items-center justify-center gap-3 px-6 text-center text-sm text-white/65">
        <span className="size-2 shrink-0 animate-pulse rounded-full bg-[#c7ec4a]" />
        {emptyText ?? "The recorder fills in as the gremlin acts. Every tick is one step."}
      </div>
    );
  }

  return (
    <svg
      viewBox={`0 0 ${W} ${H}`}
      preserveAspectRatio="none"
      className="recorder-svg h-full w-full cursor-crosshair touch-none rounded-lg select-none"
      role="slider"
      aria-label="Flight recorder"
      aria-valuemin={0}
      aria-valuemax={steps.length - 1}
      aria-valuenow={sel}
      aria-valuetext={`Step ${sel + 1} of ${steps.length}`}
      tabIndex={0}
      onPointerDown={handlePointer}
      onPointerMove={(e) => {
        if (e.buttons === 1) handlePointer(e);
      }}
    >
      {/* grid lines */}
      <line x1={padL} x2={W - padR} y1={top} y2={top} stroke="rgba(255,255,255,0.14)" strokeWidth={1} strokeDasharray="2 5" vectorEffect="non-scaling-stroke" />
      <line x1={padL} x2={W - padR} y1={bottom} y2={bottom} stroke="rgba(255,255,255,0.1)" strokeWidth={1} strokeDasharray="2 5" vectorEffect="non-scaling-stroke" />
      <line x1={padL} x2={W - padR} y1={axisY} y2={axisY} stroke="rgba(255,255,255,0.16)" strokeWidth={1} vectorEffect="non-scaling-stroke" />

      <text
        x={padL}
        y={top - 5}
        fontSize={9}
        fill="rgba(255,255,255,0.62)"
        className="hidden sm:inline"
        style={{ fontFamily: "'B612 Mono', monospace", letterSpacing: "0.08em" }}
      >
        INTERACTION LATENCY · PEAK {maxLatency} MS
      </text>
      <text
        x={W - padR}
        y={top - 5}
        fontSize={9}
        textAnchor="end"
        fill="rgba(255,255,255,0.62)"
        className="hidden sm:inline"
        style={{ fontFamily: "'B612 Mono', monospace", letterSpacing: "0.08em" }}
      >
        STEP {sel + 1}/{steps.length}
      </text>

      {/* latency trace */}
      {hasLatency && (
        <>
          <path d={`${latencyPath} L${x(steps.length - 1).toFixed(1)},${bottom} L${x(0).toFixed(1)},${bottom} Z`} fill={TAPE_PRIMER} fillOpacity={0.13} />
          <path d={latencyPath} fill="none" stroke={TAPE_PRIMER} strokeWidth={1.7} strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
        </>
      )}

      {traces.map((line) => (
        <polyline key={line.id} fill="none" stroke={line.color} strokeWidth="1.6" vectorEffect="non-scaling-stroke" points={line.points}>
          <title>{line.label}</title>
        </polyline>
      ))}

      {/* step ticks */}
      {steps.map((s, i) => {
        const err = errorSteps.has(s.stepId);
        return (
          <g key={s.stepId}>
            <line
              x1={x(i)}
              x2={x(i)}
              y1={axisY - (err ? 11 : 5)}
              y2={axisY + 4}
              stroke={err ? TAPE_RED : "rgba(255,255,255,0.32)"}
              strokeWidth={err ? 2.4 : 1}
              vectorEffect="non-scaling-stroke"
            />
            {err && <circle cx={x(i)} cy={axisY - 14} r={2.3} fill={TAPE_RED} />}
          </g>
        );
      })}

      {/* finding tags hanging from the strip */}
      {tagLayout.map(({ f, fx, anchor, row }) => {
        const ty = findingsY + row * 18;
        const cleared = f.verdict?.decision === "not-a-bug";
        const confirmed = f.verdict?.decision === "bug" || f.status === "confirmed";
        const dead = f.status === "not-reproduced";
        const tone = cleared ? "fill-[#237a4f]" : confirmed ? "fill-[#cf333a]" : dead ? "fill-[#4b5568]" : "fill-[#e3a917]";
        const ink = !cleared && !confirmed && !dead;
        const short = f.id.replace("GR-", "");
        return (
          <g key={f.id} className="hidden cursor-pointer sm:inline"
            onPointerDown={(event) => event.stopPropagation()} onClick={() => onFinding(f.id)}>
            <title>{`${f.id} · ${f.title}`}</title>
            <line x1={anchor} x2={fx} y1={axisY + 4} y2={ty} stroke="rgba(255,255,255,0.22)" strokeWidth={1} vectorEffect="non-scaling-stroke" />
            <rect x={fx - 13} y={ty} width={26} height={17} rx={4} className={tone} stroke="#101625" strokeWidth={1.5} />
            <circle cx={fx - 8.5} cy={ty + 8.5} r={1.4} fill={ink ? "rgba(20,27,46,0.45)" : "rgba(16,22,37,0.55)"} />
            <text
              x={fx + 1.5}
              y={ty + 11.8}
              fontSize={9}
              textAnchor="middle"
              className={cn("font-mono font-bold", ink ? "fill-[#141b2e]" : "fill-white")}
            >
              {short}
            </text>
          </g>
        );
      })}

      {traces.length > 0 && (
        <g fontSize={9} className="font-mono">
          <text x={W / 2 - 50} y={top - 5} fill="#88baff">— Heap</text>
          <text x={W / 2 + 4} y={top - 5} fill="#ffbe82">— DOM nodes</text>
        </g>
      )}

      {/* Keep the playhead from intercepting clicks on the selected tag. */}
      <g pointerEvents="none">
        <line
          x1={x(sel)}
          x2={x(sel)}
          y1={2}
          y2={H - 2}
          stroke={TAPE_PRIMER}
          strokeWidth={1.5}
          vectorEffect="non-scaling-stroke"
          style={{ transition: "all 120ms linear" }}
        />
        <rect x={x(sel) - 4} y={0} width={8} height={6} rx={1.5} fill={TAPE_PRIMER} />
      </g>
    </svg>
  );
}
