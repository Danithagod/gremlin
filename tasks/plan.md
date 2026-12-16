# Gremlin remediation plan

The review predates 6738f6a. Keep its bounded click waits, stateful trail recovery, parallel triage, form state and clean shop improvements. Verify the working tree against the original PRD. The original milestones already ran. This pass closes their gaps.

1. Lock down evidence handling, scope, profile defaults and budget accounting. Keep model calls in Brain and browser code in target-web.
2. Match each planted bug to one confirmed finding using its verified signal, action and context. Exercise the disabled-bugs control. Treat old scores as historical until rechecked.
3. Complete Studio review, calibration, live progress, map and degradation. Preserve the current visual design.
4. Exercise the remaining functional QA modes and detectors. Run unit, build, type and local browser checks. Report incomplete checks explicitly.

## Shared interfaces

Preserve the existing run events. Send budget.updated every second using used.steps, used.timeMs, used.modelCalls and budgets. Send metric.sampled and step.completed during additional phases and log verification progress. Graph uses the existing nodes and edges endpoint. Step evidence lives in steps/<stepId>/console.txt and network.json. Verdict POST accepts decision, severityOverride, note and ignoreSimilar. Run summary may include summaryText and precision as a 0–1 fraction. No new service is needed.

## Constraints and verification

Use only owned local targets. Destructive actions require explicit opt-in. Do not exercise vulnerability discovery or credential attacks. Never count a failed or truncated test process as a pass. Keep old run folders readable. A human verdict sample and two distinct owned apps require genuine inputs. No synthetic verdicts count as human review. See [checklist](todo.md).
