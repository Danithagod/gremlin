import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, Copy, Send, Wrench } from "lucide-react";
import { api } from "@/api";
import { useAgent } from "@/useAgent";
import { cn } from "@/lib/utils";

const WATCH_FOR_REPLAY_MS = 30 * 60_000;

const time = (at: number) => new Date(at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

const quiet =
  "h-9 rounded-[10px] px-2 text-[12.5px] font-medium text-muted-foreground underline-offset-2 outline-none hover:text-foreground hover:underline focus-visible:ring-2 focus-visible:ring-ring";
const outline =
  "flex h-9 items-center gap-1.5 rounded-[10px] border-[1.5px] border-input bg-paper px-3 text-[12.5px] font-semibold outline-none transition-all duration-200 hover:border-ring focus-visible:ring-2 focus-visible:ring-ring active:translate-y-px disabled:opacity-60";
const primary =
  "flex h-10 items-center gap-1.5 rounded-[10px] bg-primary px-4 text-[13px] font-semibold text-primary-foreground outline-none transition-all duration-200 hover:brightness-95 focus-visible:ring-2 focus-visible:ring-ring active:translate-y-px disabled:opacity-60";

/**
 * The Fix button (decisions, 21 Dec 2026, asked for by Danish): hands a finding or design issue
 * to the coding agent's OpenCode session, with the person's note, and opens the agent's panel to
 * watch it work. After that the person settles for the fix, or not: "Not yet" sends the agent a
 * follow-up in their words. For a finding, the replay after a fix says whether it held, and "Fix
 * again" tells the agent when it did not. With no session open here, the prompt is copied instead.
 */
export function FixWithAgent({ runId, kind, id, canReplay }: { runId: string; kind: "finding" | "design"; id: string; canReplay: boolean }) {
  const agent = useAgent();
  const session = agent.connected ? agent.session : null;
  const working = session?.busySince != null;
  const queryClient = useQueryClient();
  const fixes = useQuery({
    queryKey: ["fixes", runId],
    queryFn: () => api.fixes(runId),
    // Only while a sent fix waits for its replay: that is when the answer can change.
    refetchInterval: (q) => {
      const r = q.state.data?.[id];
      const waiting = canReplay && r?.sentAt != null && !(r.replay && r.replay.at > r.sentAt) && Date.now() - r.sentAt < WATCH_FOR_REPLAY_MS;
      return waiting ? 3000 : false;
    },
  });
  const record = fixes.data?.[id];
  const sentAt = record?.sentAt ?? null;
  const settledAt = record?.settledAt ?? null;
  const replay = sentAt != null && record?.replay && record.replay.at > sentAt ? record.replay : null;
  const held = replay != null && replay.attempts > 0 && replay.reproduced === 0;
  const failed = replay != null && replay.reproduced > 0;

  // The note goes with a first fix; after one, the same box carries a follow-up ("Not yet").
  const [note, setNote] = useState("");
  const [noteOpen, setNoteOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null);
  const [manualCopy, setManualCopy] = useState<string | null>(null);
  const followUp = sentAt != null && noteOpen;

  const refresh = () => queryClient.invalidateQueries({ queryKey: ["fixes", runId] });

  const send = async (asFollowUp: boolean) => {
    setBusy(true);
    setMessage(null);
    setManualCopy(null);
    try {
      const got = await api.fix(runId, { kind, id, note: note.trim() || undefined, send: Boolean(session), followUp: asFollowUp || undefined });
      if (got.sent) {
        setNote("");
        setNoteOpen(false);
        await refresh();
        // Stay on this run while the agent fixes it; a session it opens to re-check is offered.
        window.dispatchEvent(new CustomEvent("gremlin:stay"));
        window.dispatchEvent(new CustomEvent("gremlin:agent"));
        return;
      }
      // No session (or OpenCode refused it): the same prompt, for any coding agent.
      try {
        await navigator.clipboard.writeText(got.prompt);
        setMessage({ text: got.code === "refused" ? `${got.error} The prompt is copied: paste it into your agent.` : "Copied. Paste it into your coding agent.", error: got.code === "refused" });
      } catch {
        setManualCopy(got.prompt);
        setMessage({ text: "Copy this into your coding agent.", error: false });
      }
    } catch (err) {
      setMessage({ text: err instanceof Error ? err.message : String(err), error: true });
    } finally {
      setBusy(false);
    }
  };

  const settle = async (settled: boolean) => {
    setBusy(true);
    setMessage(null);
    try {
      await api.settle(runId, id, settled);
      if (settled) setNoteOpen(false);
      await refresh();
    } catch (err) {
      setMessage({ text: err instanceof Error ? err.message : String(err), error: true });
    } finally {
      setBusy(false);
    }
  };

  const helper = session
    ? working
      ? "Your agent is busy. It starts on this as soon as its current work ends."
      : kind === "finding"
        ? `Your agent in OpenCode reads the evidence, fixes the code${canReplay ? " and replays it to prove the fix" : ""}.`
        : "Your agent in OpenCode fixes the styles with your tokens and measures the page again."
    : "No agent session is open in this project. The prompt works in any coding agent.";

  const noteBox = noteOpen && (
    <textarea
      autoFocus
      className="block w-full resize-y rounded-[10px] border-[1.5px] border-input bg-card p-2 text-[13px] outline-none focus-visible:border-ring"
      rows={2}
      maxLength={2000}
      placeholder={followUp ? "What is still not right? Your agent gets it as a follow-up." : "Where to look, what to keep. Sent with the fix."}
      value={note}
      onChange={(e) => setNote(e.target.value)}
      aria-label={followUp ? "Follow-up for your agent" : "Note for your agent"}
    />
  );

  return (
    <div className="flex flex-col gap-2">
      {settledAt != null ? (
        <div className="flex flex-wrap items-center gap-x-2 rounded-[10px] border-[1.5px] border-success/35 bg-success/10 px-2.5 py-2 text-[12.5px] leading-snug">
          <span className="flex items-center gap-1.5 font-semibold text-success">
            <CheckCircle2 className="size-4 shrink-0" /> Settled at {time(settledAt)}. You accepted this fix.
          </span>
          <button type="button" onClick={() => settle(false)} disabled={busy} className="ml-auto text-[12px] text-muted-foreground underline-offset-2 hover:text-foreground hover:underline">
            Not settled after all
          </button>
        </div>
      ) : (
        <>
          {sentAt != null && (
            <div
              className={cn(
                "rounded-[10px] border-[1.5px] px-2.5 py-2 text-[12.5px] leading-snug",
                held ? "border-success/35 bg-success/10" : failed ? "border-destructive/35 bg-destructive/10" : "border-border bg-paper",
              )}
            >
              {held ? (
                <span className="flex items-start gap-1.5 font-semibold text-success">
                  <CheckCircle2 className="mt-px size-4 shrink-0" /> Fixed. The replay no longer reproduces it (0 of {replay!.attempts}).
                </span>
              ) : failed ? (
                <span className="block font-semibold text-destructive">
                  The fix did not hold: the replay still reproduces it {replay!.reproduced} of {replay!.attempts} times.
                </span>
              ) : (
                <span className="block">
                  Sent to your agent at {time(sentAt)}.{" "}
                  <span className="text-muted-foreground">
                    {canReplay ? "The result shows here when it replays the reproduction." : kind === "design" ? "Look again on the page to see the change." : "Watch it in the agent's panel."}
                  </span>
                </span>
              )}
              {replay && <span className="mt-0.5 block text-[11.5px] text-muted-foreground">Replayed at {time(replay.at)}{failed ? ". Fix again tells the agent it did not hold." : ""}</span>}
            </div>
          )}
          {(sentAt == null || (working && !held)) && <p className="text-[12px] leading-snug text-muted-foreground">{helper}</p>}
          {noteBox}
          <div className="flex flex-wrap items-center gap-2">
            {sentAt == null ? (
              <>
                <button type="button" onClick={() => send(false)} disabled={busy} className={primary}>
                  {session ? <Wrench className="size-4" /> : <Copy className="size-4" />}
                  {busy ? (session ? "Sending…" : "Copying…") : session ? "Fix with your agent" : "Copy fix prompt"}
                </button>
                {!noteOpen && (
                  <button type="button" onClick={() => setNoteOpen(true)} className={quiet}>
                    Add a note
                  </button>
                )}
              </>
            ) : followUp ? (
              <>
                <button type="button" onClick={() => send(true)} disabled={busy || !note.trim()} className={primary}>
                  <Send className="size-4" /> {busy ? "Sending…" : session ? "Send to your agent" : "Copy the follow-up"}
                </button>
                <button type="button" onClick={() => setNoteOpen(false)} className={quiet}>
                  Cancel
                </button>
              </>
            ) : (
              <>
                {failed && (
                  <button type="button" onClick={() => send(false)} disabled={busy} className={primary}>
                    <Wrench className="size-4" /> {busy ? "Sending…" : "Fix again"}
                  </button>
                )}
                <button type="button" onClick={() => settle(true)} disabled={busy} className={cn(outline, held && "border-success/50 text-success")}>
                  <CheckCircle2 className="size-4" /> Settle
                </button>
                <button type="button" onClick={() => setNoteOpen(true)} disabled={busy} className={outline}>
                  Not yet
                </button>
                {session && (
                  <button type="button" onClick={() => window.dispatchEvent(new CustomEvent("gremlin:agent"))} className={quiet}>
                    Watch the agent
                  </button>
                )}
              </>
            )}
          </div>
        </>
      )}
      {message && <p className={cn("text-[12px] leading-snug", message.error ? "text-destructive" : "text-muted-foreground")}>{message.text}</p>}
      {manualCopy && (
        <textarea readOnly className="block h-28 w-full resize-y rounded-[10px] border-[1.5px] border-input bg-paper p-2 font-mono text-[11.5px]" value={manualCopy} onFocus={(e) => e.currentTarget.select()} aria-label="Fix prompt" />
      )}
    </div>
  );
}
