import { useEffect, useMemo, useState } from "react";
import { api, artifactUrl } from "@/api";
import { cn } from "@/lib/utils";
import type { FindingView, GraphView, StepView, SurfaceView } from "@/types";

interface Props {
  runId: string;
  finished: boolean;
  surfaces: SurfaceView[];
  steps: StepView[];
  findings: FindingView[];
  onStep: (index: number) => void;
  onFinding: (id: string) => void;
}

const column = 196;
const row = 82;
const width = 154;
const height = 56;

function screenName(node: GraphView["nodes"][number]) {
  try {
    return node.label || new URL(node.url).pathname || node.id;
  } catch {
    return node.label || node.url || node.id;
  }
}

export function RunMap({ runId, finished, surfaces, steps, findings, onStep, onFinding }: Props) {
  const [saved, setSaved] = useState<GraphView>();
  const [selected, setSelected] = useState("");
  useEffect(() => {
    if (!finished) return;
    let active = true;
    api.graph(runId).then((graph) => {
      if (active && graph.nodes.length) setSaved(graph);
    }).catch(() => {
      // Partly recorded runs may only have step events.
    });
    return () => { active = false; };
  }, [finished, runId]);

  const graph = useMemo(() => {
    const edges = saved?.edges ?? steps.map((s) => ({
      from: s.surfaceId, to: s.afterSurfaceId, actionLabel: s.actionLabel, stepId: s.stepId,
    }));
    const depth = new Map<string, number>();
    if (surfaces.length) depth.set(surfaces[0].surfaceId, 0);
    for (const edge of edges) {
      if (!depth.has(edge.to)) depth.set(edge.to, (depth.get(edge.from) ?? 0) + 1);
    }
    const nodes = saved?.nodes ?? surfaces.map((s) => ({
      id: s.surfaceId, url: s.url, label: "", depth: depth.get(s.surfaceId) ?? 0,
    }));
    const stepById = new Map(steps.map((step) => [step.stepId, step]));
    const slots = new Map<number, number>();
    const points = nodes.map((node) => {
      const col = Math.max(0, node.depth);
      const slot = slots.get(col) ?? 0;
      slots.set(col, slot + 1);
      const hits = findings.filter((finding) => stepById.get(finding.stepIds[0])?.afterSurfaceId === node.id);
      return { ...node, hits, x: 16 + col * column, y: 16 + slot * row };
    });
    const byId = new Map(points.map((node) => [node.id, node]));
    const links = new Map<string, { d: string; from: string; to: string; actions: Set<string> }>();
    for (const edge of edges) {
      const source = byId.get(edge.from);
      const dest = byId.get(edge.to);
      if (!source || !dest || source === dest) continue;
      const key = edge.from + "-" + edge.to;
      if (!links.has(key)) {
        const right = source.x <= dest.x;
        const start = source.x + (right ? width : 0);
        const end = dest.x + (right && source.x !== dest.x ? 0 : width);
        const y1 = source.y + height / 2;
        const y2 = dest.y + height / 2;
        const shift = right ? 22 : -22;
        const control = source.x === dest.x ? end + shift : end - shift;
        const d = `M ${start} ${y1} C ${start + shift} ${y1} ${control} ${y2} ${end} ${y2}`;
        links.set(key, { d, from: source.id, to: dest.id, actions: new Set() });
      }
      links.get(key)!.actions.add(edge.actionLabel);
    }
    return { points, links, edges, width: Math.max(1, ...points.map((n) => n.x + column)), height: Math.max(1, ...points.map((n) => n.y + row)) };
  }, [saved, surfaces, findings, steps]);

  const active = graph.points.find((node) => node.id === selected) ?? graph.points[0];
  if (!active) return <p className="p-5 text-sm text-muted-foreground sm:p-6">The map fills in when Gremlin discovers screens.</p>;
  const entry = steps.find((s) => s.afterSurfaceId === active.id && s.screenshotAfter);
  const shot = entry?.screenshotAfter ?? steps.find((s) => s.surfaceId === active.id)?.screenshotBefore;
  const actions = new Map(graph.edges.filter((edge) => edge.from === active.id).map((edge) => [edge.actionLabel + edge.to, edge]));

  return (
    <div className="grid min-h-[340px] gap-0 lg:h-full lg:min-h-0 lg:grid-cols-[minmax(0,1fr)_340px] lg:grid-rows-[minmax(0,1fr)]">
      <div className="h-[320px] min-w-0 overflow-auto bg-paper sm:h-[380px] lg:h-auto" style={{
        backgroundImage: "radial-gradient(color-mix(in oklch,var(--stone) 22%, transparent) 1px, transparent 1px)",
        backgroundSize: "16px 16px",
      }}>
        <div className="relative" style={{ width: graph.width, height: graph.height }}>
          <svg aria-hidden="true" width={graph.width} height={graph.height} className="absolute inset-0 text-stone/70">
            <defs>
              <marker id="map-arrow" viewBox="0 0 10 10" refX="10" refY="5" markerWidth="5" markerHeight="5" orient="auto">
                <path d="M0 0 L10 5 L0 10 Z" fill="currentColor" />
              </marker>
            </defs>
            {[...graph.links.entries()].map(([key, link]) => (
              <path key={key} d={link.d} markerEnd="url(#map-arrow)" fill="none" stroke="currentColor" strokeWidth="2"
                opacity={link.from === active.id || link.to === active.id ? 0.95 : 0.2}>
                <title>{[...link.actions].join(", ")}</title>
              </path>
            ))}
          </svg>
          {graph.points.map((node) => (
            <button key={node.id} type="button" title={screenName(node)} aria-pressed={node.id === active.id}
              onClick={() => setSelected(node.id)} style={{ left: node.x, top: node.y, width, height }}
              className={cn("absolute rounded-[12px] border-[1.5px] border-input bg-card px-3 text-left focus-visible:ring-2 focus-visible:ring-ring",
                node.id === active.id ? "border-ring bg-oat text-foreground shadow-soft" : "hover:border-ring")}>
              <span className="flex justify-between font-mono text-[11px]">
                {node.id}
                {node.hits.length > 0 && <span className="rounded-[6px] bg-destructive/15 px-1 text-destructive">{node.hits.length} flagged</span>}
              </span>
              <span className="block truncate text-sm font-semibold">{screenName(node)}</span>
            </button>
          ))}
        </div>
      </div>
      <aside className="min-w-0 space-y-3 border-t p-3.5 sm:p-4 lg:overflow-y-auto lg:border-t-0 lg:border-l">
        <div>
          <h3 className="text-[20px] font-semibold [overflow-wrap:anywhere]">{active.id} · {screenName(active)}</h3>
          <p className="font-mono text-[11px] text-muted-foreground [overflow-wrap:anywhere]">{active.url}</p>
        </div>
        {shot ? <img alt={screenName(active)} src={artifactUrl(runId, shot)} className="w-full rounded-lg border" /> : <p className="text-sm">No screenshot available.</p>}
        {active.hits.map((f) => (
          <button key={f.id} type="button" onClick={() => onFinding(f.id)} className="block text-left text-sm font-medium text-blueprint underline">
            {f.id} · {f.title}
          </button>
        ))}
        <div className="annotation">Actions from this screen</div>
        <ul className="divide-y">
          {[...actions.values()].map((edge) => {
            const index = steps.findIndex((step) => step.stepId === edge.stepId);
            return (
              <li key={edge.stepId}>
                <button type="button" disabled={index < 0} onClick={() => onStep(index)}
                  className="flex w-full justify-between gap-3 py-1.5 text-left text-[13px] hover:text-blueprint">
                  <span className="min-w-0 [overflow-wrap:anywhere]">{edge.actionLabel}</span>
                  <span className="shrink-0 font-mono text-xs">→ {edge.to}</span>
                </button>
              </li>
            );
          })}
        </ul>
      </aside>
    </div>
  );
}
