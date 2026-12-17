import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { shallow, useRunSelect } from "@/useRun";

const VERB: Record<string, string> = { click: "Clicking", type: "Typing", select: "Choosing" };

/** Who chose the step, as shown beside the cursor. */
const ACTOR: Record<string, string> = { rules: "rules", model: "model", agent: "agent", replay: "replay" };

/** What a model task is doing, in words. Names come from the brain's task names. */
const TASK: Record<string, string> = {
  "judge-step": "judging the last step",
  "spec-surface": "writing what this screen should do",
  "label-surface": "naming this screen",
  "mission-step": "choosing the next step",
  "propose-missions": "planning journeys",
  triage: "triaging a signal",
  adjudicate: "checking a broken expectation",
  "write-steps": "writing repro steps",
  "summarize-run": "summarising the run",
  "design-review": "reviewing the design",
};

/**
 * The gremlin's cursor over the live view. Every cue comes from a real event:
 * - the cursor and ring sit on the element the browser is about to act on (agent.pointer,
 *   measured just before the click, fill or select); the short glide between two real
 *   positions is the only animation that does not correspond to anything;
 * - the label names the action and who chose it (step.started actor: rules, model, agent);
 * - "Looking" shows only while a model request with a screenshot is in flight, and
 *   "Thinking" while one without a screenshot is (model.started until model.call).
 * Positions are percentages of the page, so they line up with the frame at any size.
 */
function AgentOverlay({ runId }: { runId: string }) {
  const { pointer, acting, actor, modelActive } = useRunSelect(
    runId,
    (s) => ({ pointer: s.pointer, acting: s.acting, actor: s.actor, modelActive: s.modelActive }),
    shallow,
  );
  const seeing = modelActive.find((c) => c.vision);
  const thinking = modelActive[0];
  const call = seeing ?? thinking;

  const pct = (v: number, of: number) => `${Math.max(0, Math.min(100, (v / Math.max(of, 1)) * 100))}%`;
  const cx = pointer ? pct(pointer.x + pointer.w / 2, pointer.vw) : "50%";
  const cy = pointer ? pct(pointer.y + pointer.h / 2, pointer.vh) : "45%";
  const label = acting || !call
    ? `${VERB[pointer?.kind ?? ""] ?? "Acting"}${actor && ACTOR[actor] ? ` · ${ACTOR[actor]}` : ""}`
    : `${seeing ? "Model looking" : "Model thinking"} · ${TASK[call.task] ?? call.task}`;

  return (
    <div aria-hidden className="pointer-events-none absolute inset-0 overflow-hidden">
      {seeing && <div className="agent-scan absolute inset-x-0 h-1/4" />}

      {pointer && (
        <div
          key={`ring-${pointer.seq}`}
          className="agent-ring absolute rounded-[8px]"
          style={{ left: pct(pointer.x, pointer.vw), top: pct(pointer.y, pointer.vh), width: pct(pointer.w, pointer.vw), height: pct(pointer.h, pointer.vh) }}
        />
      )}

      <div className="agent-cursor absolute" style={{ left: cx, top: cy, opacity: pointer || call ? 1 : 0 }}>
        {pointer && <span key={`ripple-${pointer.seq}`} className="agent-ripple absolute -top-4 -left-4 size-8 rounded-full" />}
        <svg viewBox="0 0 20 22" className="relative size-[22px] drop-shadow-[0_2px_3px_rgba(0,0,0,0.3)]">
          <path d="M2 1.5 2 17.5 6.6 13.4 9.6 20.2 12.6 18.9 9.7 12.2 16 12.2Z" fill="#2a2826" stroke="#fff" strokeWidth="1.6" strokeLinejoin="round" />
        </svg>
        {(pointer || call) && (
          <span className="absolute top-5 left-4 rounded-[8px] bg-primer px-2 py-0.5 text-[11.5px] font-bold whitespace-nowrap text-[#2a2826] shadow-soft">
            {label}
          </span>
        )}
      </div>
    </div>
  );
}

/**
 * The live browser: Chromium's screencast of the page the gremlin is driving, painted on a
 * canvas as frames arrive. Frames never pass through React state, so the stream redraws
 * only this canvas. Only the newest frame is decoded; frames that arrive meanwhile are
 * skipped, so a slow machine shows fewer frames instead of falling behind.
 */
export function LiveScreen({ runId, onEnd, onReady, className }: { runId: string; onEnd?: () => void; onReady?: () => void; className?: string }) {
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [ready, setReady] = useState(false);
  // The frame's own size, and the largest rect of that shape that fits the stage.
  const [frame, setFrame] = useState({ w: 1280, h: 800 });
  const [fit, setFit] = useState<{ w: number; h: number } | null>(null);

  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const measure = () => {
      const scale = Math.min(el.clientWidth / frame.w, el.clientHeight / frame.h);
      setFit({ w: Math.floor(frame.w * scale), h: Math.floor(frame.h * scale) });
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [frame]);

  useEffect(() => {
    let alive = true;
    let pending: string | null = null;
    let busy = false;
    let shown = false;
    const source = new EventSource(`/api/runs/${runId}/live`);

    const paint = async () => {
      if (busy || !pending) return;
      busy = true;
      const data = pending;
      pending = null;
      try {
        const bytes = Uint8Array.from(atob(data), (ch) => ch.charCodeAt(0));
        const bitmap = await createImageBitmap(new Blob([bytes], { type: "image/jpeg" }));
        const el = canvas.current;
        if (alive && el) {
          if (el.width !== bitmap.width || el.height !== bitmap.height) {
            el.width = bitmap.width;
            el.height = bitmap.height;
            setFrame({ w: bitmap.width, h: bitmap.height });
          }
          el.getContext("2d")?.drawImage(bitmap, 0, 0);
          if (!shown) {
            shown = true;
            setReady(true);
            onReady?.();
          }
        }
        bitmap.close();
      } catch {
        // A frame that fails to decode is skipped; the next one replaces it.
      } finally {
        busy = false;
        if (pending) void paint();
      }
    };

    source.addEventListener("frame", (e) => {
      pending = (e as MessageEvent<string>).data;
      void paint();
    });
    source.addEventListener("end", () => {
      source.close();
      if (alive) onEnd?.();
    });
    return () => {
      alive = false;
      source.close();
    };
    // The callbacks are read once per stream; new ones do not need a new stream.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [runId]);

  return (
    <div ref={box} className={className} style={{ visibility: ready ? "visible" : "hidden" }}>
      <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 overflow-hidden rounded-[10px] bg-card shadow-soft" style={fit ? { width: fit.w, height: fit.h } : undefined}>
        <canvas ref={canvas} aria-label="Live view of the app under test" className="block size-full" />
        <AgentOverlay runId={runId} />
      </div>
    </div>
  );
}
