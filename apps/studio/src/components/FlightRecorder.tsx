import { useMemo } from "react";
import type { FindingView, SignalView, StepView } from "../types";

interface Props {
  steps: StepView[];
  signals: SignalView[];
  findings: FindingView[];
  selected: number; // selected step index, -1 = latest
  onSelect: (index: number) => void;
}

/**
 * The flight recorder (PRD 16.2): the whole run on one time axis. Ticks for every step,
 * an interaction-latency trace, red marks for errors, and finding tags hanging below.
 */
export function FlightRecorder({ steps, signals, findings, selected, onSelect }: Props) {
  const W = 1000;
  const H = 140;
  const padL = 8;
  const padR = 8;
  const top = 10;
  const latencyTop = 14;
  const latencyBottom = 70;
  const axisY = 84;
  const findingsY = 96;

  const n = Math.max(steps.length, 1);
  const x = (i: number) => padL + ((W - padL - padR) * (i + 0.5)) / Math.max(n, 1);

  const { maxLatency, latencyPath, errorSteps, tickEvery } = useMemo(() => {
    const latencies = steps.map((s) => s.interactionMs ?? 0);
    const maxL = Math.max(100, ...latencies);
    const path = steps
      .map((s, i) => {
        const l = s.interactionMs ?? 0;
        const y = latencyBottom - ((latencyBottom - latencyTop) * Math.min(l, maxL)) / maxL;
        return `${i === 0 ? "M" : "L"}${x(i).toFixed(1)},${y.toFixed(1)}`;
      })
      .join(" ");
    const err = new Set<string>();
    for (const sig of signals) err.add(sig.stepId);
    const every = n > 90 ? 10 : n > 45 ? 5 : 1;
    return { maxLatency: maxL, latencyPath: path, errorSteps: err, tickEvery: every };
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

  return (
    <div className="recorder-plot">
      {steps.length === 0 ? (
        <div className="empty" style={{ padding: 24 }}>
          The recorder fills in as the gremlin acts. Every tick is one step.
        </div>
      ) : (
        <svg
          viewBox={`0 0 ${W} ${H}`}
          preserveAspectRatio="none"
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
          {/* baseline */}
          <line x1={padL} x2={W - padR} y1={axisY} y2={axisY} stroke="var(--rivet)" strokeWidth={1} />
          <line x1={padL} x2={W - padR} y1={latencyBottom} y2={latencyBottom} stroke="var(--rivet)" strokeWidth={0.5} strokeDasharray="2 3" />
          <text x={padL} y={latencyTop - 2} fontSize={9} fill="var(--ink-soft)" fontFamily="B612 Mono, monospace">
            latency · max {maxLatency}ms
          </text>

          {/* interaction latency trace */}
          {steps.some((s) => (s.interactionMs ?? 0) > 0) && (
            <path d={latencyPath} fill="none" stroke="var(--blueprint)" strokeWidth={1.5} vectorEffect="non-scaling-stroke" />
          )}

          {/* step ticks */}
          {steps.map((s, i) => (
            <g key={s.stepId}>
              <line
                x1={x(i)}
                x2={x(i)}
                y1={axisY - 8}
                y2={axisY + (i % tickEvery === 0 ? 6 : 3)}
                stroke={errorSteps.has(s.stepId) ? "var(--tag-red)" : "var(--ink-soft)"}
                strokeWidth={errorSteps.has(s.stepId) ? 2.5 : 1}
                vectorEffect="non-scaling-stroke"
              />
              {errorSteps.has(s.stepId) && <circle cx={x(i)} cy={axisY - 10} r={2.2} fill="var(--tag-red)" />}
            </g>
          ))}

          {/* finding tags hanging from the strip */}
          {findings.map((f) => {
            const idx = stepIndexOf(f.stepIds[0] ?? "");
            const fx = idx >= 0 ? x(idx) : padL + 6;
            const fill = f.status === "confirmed" ? "var(--tag-red)" : f.status === "not-reproduced" ? "var(--rivet)" : "var(--tag-yellow)";
            const short = f.id.replace("GR-", "");
            return (
              <g key={f.id}>
                <line x1={fx} x2={fx} y1={axisY + 6} y2={findingsY} stroke="var(--ink-soft)" strokeWidth={1} vectorEffect="non-scaling-stroke" />
                <rect x={fx - 1} y={findingsY} width={20} height={14} fill={fill} stroke="var(--ink)" strokeWidth={0.5} />
                <text x={fx + 9} y={findingsY + 10.5} fontSize={9} textAnchor="middle" fill={f.status === "confirmed" ? "#fff" : "var(--ink)"} fontFamily="B612 Mono, monospace">
                  {short}
                </text>
              </g>
            );
          })}

          {/* playhead */}
          <line
            x1={x(sel)}
            x2={x(sel)}
            y1={4}
            y2={H - 4}
            stroke="var(--ink)"
            strokeWidth={1.5}
            vectorEffect="non-scaling-stroke"
            style={{ transition: "all 120ms linear" }}
          />
          <rect x={x(sel) - 3} y={0} width={6} height={6} fill="var(--ink)" />
        </svg>
      )}
    </div>
  );
}
