import { useMemo } from "react";
import type { FindingView, SignalView, StepView } from "@/types";
import { cn } from "@/lib/utils";

interface Props {
  steps: StepView[];
  signals: SignalView[];
  findings: FindingView[];
  selected: number; // selected step index, -1 = latest
  onSelect: (index: number) => void;
}

/**
 * The flight recorder: the whole run on one axis. Every step is a tick, the line is
 * interaction latency, red ticks are steps that raised signals, and findings hang below.
 */
export function FlightRecorder({ steps, signals, findings, selected, onSelect }: Props) {
  const W = 1000;
  const H = 148;
  const padL = 10;
  const padR = 10;
  const top = 16;
  const bottom = 86;
  const axisY = 98;
  const findingsY = 112;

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

  const stepIndexOf = (stepId: string) => steps.findIndex((s) => s.stepId === stepId);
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
      <div className="flex h-full min-h-28 items-center justify-center px-6 text-sm text-muted-foreground">
        The recorder fills in as the gremlin acts. Every tick is one step.
      </div>
    );
  }

  return (
    <svg
      viewBox={`0 0 ${W} ${H}`}
      preserveAspectRatio="none"
      className="h-full w-full cursor-crosshair touch-none select-none"
      role="slider"
      aria-label="Flight recorder"
      aria-valuemin={0}
      aria-valuemax={steps.length - 1}
      aria-valuenow={sel}
      tabIndex={0}
      onPointerDown={handlePointer}
      onPointerMove={(e) => {
        if (e.buttons === 1) handlePointer(e);
      }}
    >
      {/* grid lines */}
      <line x1={padL} x2={W - padR} y1={top} y2={top} className="stroke-border" strokeWidth={1} strokeDasharray="2 4" vectorEffect="non-scaling-stroke" />
      <line x1={padL} x2={W - padR} y1={bottom} y2={bottom} className="stroke-border" strokeWidth={1} strokeDasharray="2 4" vectorEffect="non-scaling-stroke" />
      <line x1={padL} x2={W - padR} y1={axisY} y2={axisY} className="stroke-border" strokeWidth={1} vectorEffect="non-scaling-stroke" />
      <text x={padL} y={top - 4} fontSize={9} className="fill-muted-foreground font-mono">
        interaction latency · peak {maxLatency} ms
      </text>

      {/* latency trace */}
      {hasLatency && (
        <>
          <path d={`${latencyPath} L${x(steps.length - 1).toFixed(1)},${bottom} L${x(0).toFixed(1)},${bottom} Z`} className="fill-primary/10" />
          <path d={latencyPath} fill="none" className="stroke-primary" strokeWidth={1.6} strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
        </>
      )}

      {/* step ticks */}
      {steps.map((s, i) => {
        const err = errorSteps.has(s.stepId);
        return (
          <g key={s.stepId}>
            <line
              x1={x(i)}
              x2={x(i)}
              y1={axisY - (err ? 10 : 5)}
              y2={axisY + 4}
              className={err ? "stroke-destructive" : "stroke-muted-foreground/50"}
              strokeWidth={err ? 2.5 : 1}
              vectorEffect="non-scaling-stroke"
            />
            {err && <circle cx={x(i)} cy={axisY - 13} r={2.2} className="fill-destructive" />}
          </g>
        );
      })}

      {/* finding tags hanging from the strip */}
      {findings.map((f) => {
        const idx = stepIndexOf(f.stepIds[0] ?? "");
        const fx = idx >= 0 ? x(idx) : padL + 12;
        const tone =
          f.verdict?.decision === "not-a-bug"
            ? "fill-emerald-500"
            : f.status === "confirmed"
              ? "fill-destructive"
              : f.status === "not-reproduced"
                ? "fill-muted-foreground/40"
                : "fill-amber-400";
        const short = f.id.replace("GR-", "");
        return (
          <g key={f.id}>
            <line x1={fx} x2={fx} y1={axisY + 4} y2={findingsY} className="stroke-border" strokeWidth={1} vectorEffect="non-scaling-stroke" />
            <rect x={fx - 12} y={findingsY} width={24} height={16} rx={3} className={cn(tone, "stroke-background")} strokeWidth={1.5} />
            <text
              x={fx}
              y={findingsY + 11.5}
              fontSize={9}
              textAnchor="middle"
              className={cn("font-mono font-medium", f.status === "confirmed" ? "fill-white" : "fill-foreground")}
            >
              {short}
            </text>
          </g>
        );
      })}

      {/* playhead */}
      <line
        x1={x(sel)}
        x2={x(sel)}
        y1={2}
        y2={H - 2}
        className="stroke-foreground"
        strokeWidth={1.5}
        vectorEffect="non-scaling-stroke"
        style={{ transition: "all 120ms linear" }}
      />
      <rect x={x(sel) - 4} y={0} width={8} height={6} rx={1.5} className="fill-foreground" />
    </svg>
  );
}
