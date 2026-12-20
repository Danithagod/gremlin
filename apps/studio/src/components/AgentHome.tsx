import type { CSSProperties } from "react";
import { AgentPanel } from "@/components/AgentPanel";
import { Icon } from "@/components/icons";
import { useAgent } from "@/useAgent";
import type { RunSummary } from "@/types";

const host = (url: string) => {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
};

/**
 * The start screen while a coding agent works in this project: its session, live, in place of
 * the start form (decision, 21 Dec 2026). Every word here comes from the session's real state:
 * working, or its turn ended. A browser session the agent opens appears as a live run.
 */
export function AgentHome({
  live,
  onOpenRun,
  onStartYourself,
  style,
}: {
  live: RunSummary | null;
  onOpenRun: (runId: string) => void;
  onStartYourself: () => void;
  style?: CSSProperties;
}) {
  const session = useAgent().session;
  const working = session?.busySince != null;
  const stopped = !working && session?.outcome === "interrupted";
  return (
    <section aria-label="Your coding agent" className="board rise-in flex min-w-0 flex-col p-2 lg:min-h-0" style={style}>
      <div className="mx-auto flex w-full max-w-[820px] flex-1 flex-col gap-3 px-1.5 pt-3 pb-1 sm:px-4 sm:pt-5 lg:min-h-0">
        <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2.5 px-1.5">
          <div className="min-w-0 flex-1">
            <h1 className="text-[22px] leading-[1.1] font-medium text-balance sm:text-[26px]">
              {working ? "Your agent is testing" : stopped ? "Your agent was stopped" : "Your agent is waiting"}
            </h1>
            <p className="mt-1.5 max-w-[560px] text-[13.5px] leading-relaxed text-muted-foreground">
              {working
                ? "It drives Gremlin from OpenCode. Each browser session it opens shows here, live, by itself."
                : "Its last turn has ended. Answer it in OpenCode to carry on, or start a run yourself."}
            </p>
          </div>
          <button
            type="button"
            onClick={onStartYourself}
            className="h-9 shrink-0 rounded-[10px] border-[1.5px] border-border bg-card px-3 text-[13px] font-semibold outline-none transition-colors hover:border-ring focus-visible:ring-2 focus-visible:ring-ring"
          >
            Start a run yourself
          </button>
        </div>

        {live && (
          <button
            type="button"
            onClick={() => onOpenRun(live.runId)}
            className="group flex items-center gap-3 rounded-[12px] border-[1.5px] border-primer bg-primer/20 px-3 py-2.5 text-left outline-none transition-colors hover:bg-primer/30 focus-visible:ring-2 focus-visible:ring-ring dark:bg-primer/10"
          >
            <span aria-hidden className="blink-dot size-2 shrink-0 rounded-full bg-success" />
            <span className="min-w-0 flex-1">
              <span className="block text-[13px] font-semibold">Live in the browser</span>
              <span className="block truncate font-mono text-[12px] text-muted-foreground tabular-nums">
                {host(live.url)} · {live.steps} step{live.steps === 1 ? "" : "s"} · {live.findings} finding{live.findings === 1 ? "" : "s"}
              </span>
            </span>
            <span className="flex items-center gap-1 text-[13px] font-semibold">
              Watch
              <Icon name="arrow" className="size-4 transition-transform duration-150 group-hover:translate-x-0.5" />
            </span>
          </button>
        )}

        <div className="flex h-[68svh] min-h-[360px] flex-col rounded-[14px] bg-paper p-1.5 sm:p-2 lg:h-auto lg:min-h-0 lg:flex-1">
          <AgentPanel />
        </div>
      </div>
    </section>
  );
}
