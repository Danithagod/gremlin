/**
 * The message the Studio's Fix button hands to the coding agent (decisions, 21 Dec 2026, asked
 * for by Danish). It names the finding and the Gremlin tools that hold its evidence and check the
 * fix, so it stays short: the agent reads the details itself with gremlin_finding and proves the
 * fix with gremlin_replay. The person's note goes last, as theirs.
 */

import { redact } from "./redact.js";
import type { DesignIssue, Finding } from "./types.js";

export interface ReplayResult {
  at: number;
  attempts: number;
  reproduced: number;
}

/** What happened to a finding or design issue since the Studio sent its fix: kept in the run folder as fixes.json. */
export interface FixRecord {
  /** When the Fix button handed it to the agent */
  sentAt?: number;
  /** The latest replay of its reproduction script, whoever ran it */
  replay?: ReplayResult;
  /** When the person settled for the fix (accepted it); null when they took that back */
  settledAt?: number | null;
  /** The latest "Look again": a fresh shot of the measured section (run-relative path, page region in CSS px) */
  look?: { at: number; path: string; region: { x: number; y: number; width: number; height: number } };
}

export interface FixOptions {
  /** What the person added for the agent: where to look, what to keep */
  note?: string;
  /** The replay after the last fix still reproduced it: say so, so the agent tries again */
  lastReplay?: ReplayResult | null;
}

const NOTE_LIMIT = 2000;

/** One line of plain text: no control characters, no runs of space, cut to a length. */
function line(text: string, limit: number): string {
  return redact(text).replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, limit);
}

function noteBlock(note: string | undefined): string[] {
  const text = redact(note ?? "").replace(/\r\n?/g, "\n").replace(/[\u0000-\u0009\u000b-\u001f\u007f]+/g, " ").trim().slice(0, NOTE_LIMIT);
  return text ? ["", "A note from me:", text] : [];
}

export function findingFixPrompt(runId: string, finding: Pick<Finding, "id" | "title" | "repro">, opts: FixOptions = {}): string {
  const ref = `{runId: "${runId}", findingId: "${finding.id}"}`;
  const replay = opts.lastReplay;
  const out = [`Fix Gremlin finding ${finding.id} from run ${runId}: "${line(finding.title, 200)}".`];
  if (replay && replay.reproduced > 0) {
    out.push("", `The last fix did not hold: the replay still reproduced it ${replay.reproduced} of ${replay.attempts} times. Look again at the cause.`);
  }
  out.push(
    "",
    `1. Read it with gremlin_finding ${ref}: the steps, what Gremlin recorded, the files it suspects and the reproduction script.`,
    "2. Find the cause in the app's source and make the smallest change that fixes it. Do not edit the reproduction script or anything in .gremlin/.",
    finding.repro
      ? `3. Confirm the fix with gremlin_replay ${ref}. If it still reproduces, keep going until the replay passes, or stop and tell me what blocks you.`
      : "3. It has no reproduction script: confirm the fix by following its steps through Gremlin (gremlin_open, gremlin_act, then gremlin_finish).",
    "4. Tell me in two or three lines what caused it and what you changed.",
    ...noteBlock(opts.note),
  );
  return out.join("\n");
}

/** A follow-up the person sends while the agent works on a fix: their words, with what it is about and how to check. */
export function followUpPrompt(runId: string, target: { kind: "finding" | "design"; id: string; title: string; canReplay: boolean }, note: string): string {
  const what = target.kind === "finding" ? "finding" : "design issue";
  const check =
    target.kind === "finding" && target.canReplay
      ? `When it is done, confirm it with gremlin_replay {runId: "${runId}", findingId: "${target.id}"}.`
      : target.kind === "finding"
        ? "When it is done, check it through Gremlin."
        : "When it is done, check the page again through Gremlin (gremlin_open, gremlin_design, gremlin_finish).";
  return [`About Gremlin ${what} ${target.id} from run ${runId} ("${line(target.title, 200)}"), which you are fixing:`, ...noteBlock(note).slice(2), "", check].join("\n");
}

export function designFixPrompt(runId: string, issue: Pick<DesignIssue, "id" | "title" | "url" | "facts" | "fix" | "token">, opts: FixOptions = {}): string {
  const out = [`Fix Gremlin design issue ${issue.id} from run ${runId}: "${line(issue.title, 200)}", on ${line(issue.url, 300)}.`, "", "What Gremlin measured:"];
  for (const f of issue.facts.slice(0, 8)) out.push(`- ${line(f.message, 240)} (${line(f.selector, 160)})`);
  if (issue.facts.length > 8) out.push(`- and ${issue.facts.length - 8} more like these`);
  if (issue.fix) out.push("", `Gremlin's suggestion: ${line(issue.fix, 400)}`);
  if (issue.token) out.push(`Every measurement traces to ${line(issue.token, 120)}: fix it once there, not at each use.`);
  out.push(
    "",
    "1. Find where these styles come from and fix them with the project's own design tokens (DESIGN.md and gremlin.design.json hold the accepted design system, if there is one). Change nothing else.",
    "2. Check the page again through Gremlin (gremlin_open on that page, gremlin_design, then gremlin_finish) and confirm the measurements are back in line.",
    "3. Tell me in two or three lines what you changed.",
    ...noteBlock(opts.note),
  );
  return out.join("\n");
}
