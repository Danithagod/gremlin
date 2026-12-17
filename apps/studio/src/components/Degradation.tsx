import { useState } from "react";
import type { MetricSample } from "@/types";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

const metrics = [
  { key: "heapMB", name: "Heap", unit: " MB", threshold: 20 },
  { key: "domNodes", name: "DOM nodes", unit: "", threshold: 20 },
  { key: "listeners", name: "Event listeners", unit: "", threshold: 20 },
  { key: "latencyMs", name: "Loop latency", unit: " ms", threshold: 50 },
] as const;

function Series({ samples, metric }: { samples: MetricSample[]; metric: typeof metrics[number] }) {
  const values = samples.map((sample) => sample.metrics[metric.key]).filter(Number.isFinite);
  if (values.length === 0) return null;
  const n = values.length;
  const first = values[0];
  const last = values[n - 1];
  const growth = first ? 100 * (last - first) / first : last ? 100 : 0;
  const center = (n - 1) / 2;
  const mean = values.reduce((sum, y) => sum + y, 0) / n;
  const xx = values.reduce((sum, _, i) => sum + (i - center) ** 2, 0);
  const xy = values.reduce((sum, y, i) => sum + (i - center) * (y - mean), 0);
  const yy = values.reduce((sum, y) => sum + (y - mean) ** 2, 0);
  const slope = xx ? xy / xx : 0;
  const r2 = xx && yy ? xy ** 2 / (xx * yy) : 0;
  const drift = n >= 3 && slope > 0 && r2 > 0.8 && growth >= metric.threshold;
  const fit = (i: number) => mean + slope * (i - center);
  const min = Math.min(...values, fit(0), fit(n - 1));
  const max = Math.max(...values, fit(0), fit(n - 1));
  const x = (i: number) => 12 + (i * 336) / Math.max(1, n - 1);
  const y = (v: number) => max === min ? 48 : 84 - ((v - min) * 72) / (max - min);
  const change = Math.abs(growth).toLocaleString(undefined, { maximumFractionDigits: 1 });
  const description = n === 1 ? `${metric.name} · first reading` :
    `${metric.name} ${growth === 0 ? "held steady" : first === 0 ? "rose from zero" : (growth > 0 ? "grew " : "fell ") + change + "%"} over ${n} repetitions.`;

  return (
    <figure className={cn("rounded-xl border bg-background/60 p-3", drift && "border-warning")}>
      <figcaption className="flex items-center justify-between gap-2 text-sm font-medium">
        {description}
        {drift && <Badge className="bg-destructive/15 text-destructive">Drift</Badge>}
      </figcaption>
      <svg role="img" aria-label={description} viewBox="0 0 360 96" className="my-1 h-24 w-full" preserveAspectRatio="none">
        {[12, 48, 84].map((pos) => <line key={pos} x1="0" x2="360" y1={pos} y2={pos} stroke="var(--border)" strokeDasharray="3 4" />)}
        <polyline points={values.map((v, i) => x(i) + "," + y(v)).join(" ")} fill="none" stroke="var(--blueprint)" strokeWidth="2" />
        {n >= 3 && <line x1={x(0)} x2={x(n - 1)} y1={y(fit(0))} y2={y(fit(n - 1))} stroke="currentColor" strokeWidth="1.5" strokeDasharray="6 4" />}
        {values.map((v, i) => <circle key={i} cx={x(i)} cy={y(v)} r="3" fill="var(--blueprint)"><title>{`${i + 1} · ${v}${metric.unit}`}</title></circle>)}
      </svg>
      <div className="flex justify-between gap-2 font-mono text-[11px] text-muted-foreground">
        <span>{first}{metric.unit} → {last}{metric.unit}</span>
        <span>{n >= 3 ? "R² " + r2.toFixed(2) + " · " : ""}limit +{metric.threshold}%</span>
      </div>
    </figure>
  );
}

export function Degradation({ samples, finished }: { samples: MetricSample[]; finished: boolean }) {
  const [selected, setSelected] = useState<string | null>(null);
  const loops = [...new Set(samples.map((s) => s.loopId))];
  const loop = selected ?? loops.at(-1);
  if (!loop) return (
    <p className="p-6 text-center text-sm text-muted-foreground sm:p-8">
      {finished ? "No soak samples were recorded. Enable Soak and Explore together to measure repeated actions." :
        "Waiting for a repeated journey. Measurements appear here during Soak."}
    </p>
  );
  const rows = samples.filter((s) => s.loopId === loop);
  return (
    <section className="h-full space-y-3 overflow-y-auto p-3.5 sm:p-4">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="mr-1 text-[17px] font-bold">Loops</h2>
        {loops.map((id) => (
          <button type="button" key={id} aria-pressed={loop === id} onClick={() => setSelected(id)}
            className="rounded-[10px] border-[1.5px] border-input bg-card px-3 py-1 font-mono text-xs aria-pressed:border-ring aria-pressed:bg-oat">
            {id}
          </button>
        ))}
        <span className="ml-auto text-[11.5px] text-muted-foreground sm:text-xs">Dashed line shows the fitted trend. Drift requires R² above 0.8.</span>
      </div>
      <div className="grid gap-3 md:grid-cols-2">
        {metrics.map((metric) => <Series key={metric.key} metric={metric} samples={rows} />)}
      </div>
    </section>
  );
}
