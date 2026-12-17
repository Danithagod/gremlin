import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { shallow, useRunSelect } from "@/useRun";

const VERB: Record<string, string> = { click: "Clicking", type: "Typing", select: "Choosing" };

/**
 * The gremlin's cursor and attention over the live view. It glides to each element before
 * acting on it, rings the element, ripples on the action, and while the gremlin looks at
 * the result and decides what to do next, a soft scan passes over the page.
 * Positions are percentages of the page, so they line up with the frame at any size.
 */
function AgentOverlay({ runId }: { runId: string }) {
  const { pointer, acting } = useRunSelect(runId, (s) => ({ pointer: s.pointer, acting: s.acting }), shallow);
  const [looking, setLooking] = useState(false);

  // "Looking" only after a short pause, so quick steps do not flash the scan on and off.
  useEffect(() => {
    if (acting) {
      setLooking(false);
      return;
    }
    const t = setTimeout(() => setLooking(true), 450);
    return () => clearTimeout(t);
  }, [acting]);

  const pct = (v: number, of: number) => `${Math.max(0, Math.min(100, (v / Math.max(of, 1)) * 100))}%`;
  const cx = pointer ? pct(pointer.x + pointer.w / 2, pointer.vw) : "50%";
  const cy = pointer ? pct(pointer.y + pointer.h / 2, pointer.vh) : "45%";

  return (
    <div aria-hidden className="pointer-events-none absolute inset-0 overflow-hidden">
      {looking && <div className="agent-scan absolute inset-x-0 h-1/4" />}

      {pointer && (
        <div
          key={`ring-${pointer.seq}`}
          className="agent-ring absolute rounded-[8px]"
          style={{ left: pct(pointer.x, pointer.vw), top: pct(pointer.y, pointer.vh), width: pct(pointer.w, pointer.vw), height: pct(pointer.h, pointer.vh) }}
        />
      )}

      <div className="agent-cursor absolute" style={{ left: cx, top: cy, opacity: pointer ? 1 : 0 }}>
        {pointer && <span key={`ripple-${pointer.seq}`} className="agent-ripple absolute -top-4 -left-4 size-8 rounded-full" />}
        <svg viewBox="0 0 20 22" className="relative size-[22px] drop-shadow-[0_2px_3px_rgba(0,0,0,0.3)]">
          <path d="M2 1.5 2 17.5 6.6 13.4 9.6 20.2 12.6 18.9 9.7 12.2 16 12.2Z" fill="#2a2826" stroke="#fff" strokeWidth="1.6" strokeLinejoin="round" />
        </svg>
        <span className="absolute top-5 left-4 rounded-[8px] bg-primer px-2 py-0.5 text-[11.5px] font-bold whitespace-nowrap text-[#2a2826] shadow-soft">
          {looking ? "Looking…" : (VERB[pointer?.kind ?? ""] ?? "Working")}
        </span>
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
