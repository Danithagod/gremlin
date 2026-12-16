#!/usr/bin/env node
/** The gremlin command (PRD 15.1). M1: run and doctor. */

import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { Command } from "commander";
import {
  RunStore,
  defaultBaseDir,
  redact,
  type Budgets,
  type ModeName,
  type RunConfig,
} from "@gremlin/core";
import { createBrain, checkBrainConnection } from "@gremlin/brain";
import { Engine, defaultBudgets, precision, reviews } from "@gremlin/engine";
import { createWebTarget, verifyRepro } from "@gremlin/target-web";
import { RunManager, serveStudio } from "@gremlin/server";
import { startMcpServer } from "@gremlin/mcp";

const VALID_MODES: ModeName[] = ["explore", "chaos", "soak", "mission"];

function parseDuration(text: string): number {
  const m = text.match(/^(\d+)(ms|s|m|h)?$/);
  if (!m) throw new Error(`Cannot parse duration "${text}". Use forms like 90s or 5m.`);
  const n = Number(m[1]);
  switch (m[2]) {
    case "ms":
      return n;
    case "s":
      return n * 1000;
    case "m":
      return n * 60_000;
    case "h":
      return n * 3_600_000;
    default:
      return n;
  }
}

const program = new Command();

program.name("gremlin").description("An exploratory tester for web apps").version("0.1.0");

program
  .command("run")
  .description("Run against a URL and write a run folder")
  .argument("<url>", "the app to test (you should own it)")
  .option("--mode <list>", "comma-separated modes (default explore,chaos,soak). Mission is optional")
  .option("--steps <n>", "step budget")
  .option("--time <duration>", "time budget, e.g. 90s or 5m")
  .option("--llm-calls <n>", "model call budget")
  .option("--auth <file>", "Playwright storage-state file")
  .option("--login <file>", "login script to run first")
  .option("--allow-origin <origin>", "additional allowed origin (repeatable)", (v, prev: string[]) => [...prev, v], [])
  .option("--allow-destructive", "exercise destructive-looking actions")
  .option("--headed", "show the browser window")
  .option("--config <file>", "load options from a JSON config file")
  .action(async (url: string, opts: Record<string, unknown>) => {
    let fileOpts: Partial<Record<string, unknown>> = {};
    if (opts.config) {
      fileOpts = JSON.parse(fs.readFileSync(opts.config as string, "utf8")) as Record<string, unknown>;
    }
    const pick = <T>(cli: T, file: T | undefined, fallback: T): T =>
      cli !== undefined && cli !== null ? cli : (file ?? fallback);

    const modes = String(pick(opts.mode, fileOpts.mode as string, "explore,chaos,soak"))
      .split(",")
      .map((m) => m.trim())
      .filter((m): m is ModeName => VALID_MODES.includes(m as ModeName));

    const budgets: Budgets = defaultBudgets({
      steps: Number(pick(opts.steps, fileOpts.steps as number, 250)),
      timeMs: parseDuration(String(pick(opts.time, fileOpts.time as string, "5m"))),
      modelCalls: Number(pick(opts.llmCalls, fileOpts.llmCalls as number, 400)),
    });

    if (!modes.length) throw new Error("Choose a supported test mode.");
    const startUrl = new URL(url);
    const allowedOrigins = [startUrl.origin, ...((opts.allowOrigin as string[]) ?? [])];

    const config: RunConfig = {
      url,
      modes,
      budgets,
      allowDestructive: opts.allowDestructive === true,
      allowedOrigins,
      headed: Boolean(pick(opts.headed, fileOpts.headed as boolean, false)),
      authFile: (opts.auth as string) ?? (fileOpts.auth as string | undefined),
      loginFile: (opts.login as string) ?? (fileOpts.login as string | undefined),
      vision: process.env.GREMLIN_VISION === "on",
    };

    if (config.allowDestructive) {
      console.warn("WARNING: destructive-looking actions are enabled. Gremlin will click things like delete and pay.");
    }

    const cwd = process.cwd();
    const baseDir = defaultBaseDir(cwd);
    const store = RunStore.newRun(baseDir);
    fs.mkdirSync(baseDir, { recursive: true });
    fs.mkdirSync(path.join(baseDir, "cache"), { recursive: true });

    const brain = createBrain({
      totalCalls: config.budgets.modelCalls,
      cacheDir: path.join(baseDir, "cache"),
      log: (level, message) => console.error(redact(`[brain:${level}] ${message}`)),
    });

    const printEvent = (event: Record<string, unknown>): void => {
      const type = event.type;
      if (type === "log") {
        console.log(redact(String(event.message)));
      } else if (type === "surface.discovered") {
        console.log(redact(`Surface ${String(event.surfaceId)}: ${String(event.url)}`));
      } else if (type === "step.completed") {
        console.log(
          redact(
            `  ${String(event.actionLabel)} → ${String(event.afterSurfaceId)} (${String(event.durationMs)}ms, settle ${String(event.settleMs)}ms)`,
          ),
        );
      } else if (type === "signal.raised") {
        const signal = event.signal as { detector: string; message: string };
        console.log(redact(`  ! ${signal.detector}: ${signal.message.slice(0, 160)}`));
      }
    };

    const engine = new Engine({
      config,
      store,
      brain,
      verify: (spec, end) => verifyRepro(spec, 3, end),
      target: (emit) =>
        createWebTarget({
          storeDir: store.root,
          writeSurface: (id: string, text: string) => store.writeText(path.join("surfaces", `${id}.txt`), text),
          emit,
        }),
      onEvent: printEvent,
    });

    try {
      const result = await engine.run();
      console.log(
        redact(
          `\nRun ${result.runId} finished (${result.stopReason}) in ${(result.durationMs / 1000).toFixed(1)}s.\n` +
            `  Surfaces: ${result.explore?.surfaces ?? 0}\n` +
            `  Steps: ${result.steps}${result.mission ? ` (mission ${result.mission.steps})` : ""}\n` +
            `  Signals: ${result.signals.length}\n` +
            `  Findings: ${result.findings.length} (${result.findings.filter((f) => f.status === "confirmed").length} confirmed). Run folder: ${store.root}`,
        ),
      );
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      console.error(redact(`The run failed: ${message}`));
      process.exitCode = 1;
    }
  });

program
  .command("studio")
  .description("Start the local server and open the Studio")
  .option("--port <n>", "port to listen on", "4318")
  .option("--no-open", "do not open a browser")
  .action(async (opts: Record<string, unknown>) => {
    const port = Number(opts.port ?? 4318);
    const manager = new RunManager(defaultBaseDir(process.cwd()));
    const studioDir = path.join(process.cwd(), "apps", "studio", "dist");
    const fontDir = path.join(process.cwd(), "apps", "studio", "public", "fonts");
    if (!fs.existsSync(studioDir)) {
      console.warn("The Studio is not built yet. Run: bun run --filter @gremlin/studio build");
    }
    const { url } = await serveStudio(manager, { port, studioDir, fontDir });
    console.log(`Gremlin Studio at ${url}`);
    if (opts.open !== false) {
      const cmd = process.platform === "win32" ? "cmd" : process.platform === "darwin" ? "open" : "xdg-open";
      const args = process.platform === "win32" ? ["/c", "start", "", url] : [url];
      import("node:child_process").then(({ spawn }) => spawn(cmd, args, { detached: true, stdio: "ignore" }).unref());
    }
  });

program
  .command("report")
  .description("Export the static HTML report for a run")
  .argument("<runId>", "the run to export")
  .option("--open", "open the report when written")
  .action(async (runId: string, opts: Record<string, unknown>) => {
    const manager = new RunManager(defaultBaseDir(process.cwd()));
    const fontDir = path.join(process.cwd(), "apps", "studio", "public", "fonts");
    const out = manager.writeReport(runId, fontDir);
    if (!out) {
      console.error(`No run folder called ${runId}.`);
      process.exitCode = 1;
      return;
    }
    console.log(`Report written to ${out}`);
    if (opts.open) {
      const cmd = process.platform === "win32" ? "cmd" : process.platform === "darwin" ? "open" : "xdg-open";
      const args = process.platform === "win32" ? ["/c", "start", "", out] : [out];
      import("node:child_process").then(({ spawn }) => spawn(cmd, args, { detached: true, stdio: "ignore" }).unref());
    }
  });

program
  .command("replay")
  .description("Re-run a finding's reproduction script")
  .argument("<findingId>", "the finding, e.g. GR-003")
  .option("--run <runId>", "which run folder to use (default: most recent)")
  .action(async (findingId: string, opts: Record<string, unknown>) => {
    const baseDir = defaultBaseDir(process.cwd());
    const runsDir = path.join(baseDir, "runs");
    if (!fs.existsSync(runsDir)) {
      console.error("No runs found. Run `gremlin run <url>` first.");
      process.exitCode = 1;
      return;
    }
    const runId = (opts.run as string) ?? fs.readdirSync(runsDir).sort().at(-1)!;
    const spec = path.join(runsDir, runId, "findings", findingId, "repro.spec.ts");
    if (!fs.existsSync(spec)) {
      console.error(`No reproduction script for ${findingId} in run ${runId}.`);
      process.exitCode = 1;
      return;
    }
    console.log(`Replaying ${findingId} three times in fresh browser contexts…`);
    const result = await verifyRepro(spec, 3);
    console.log(`Reproduced ${result.reproduced} of ${result.attempts} attempts.`);
    if (result.reproduced < result.attempts) {
      console.log(result.output.slice(-1500));
    }
    process.exitCode = result.reproduced > 0 ? 0 : 1;
  });

program
  .command("eval")
  .description("Run against buggy-shop and score against the planted bugs")
  .option("--mode <list>", "comma-separated modes (default explore,mission,chaos,soak)")
  .option("--steps <n>", "step budget")
  .option("--time <duration>", "time budget")
  .option("--llm-calls <n>", "model call budget")
  .option("--headed", "show the browser window")
  .option("--bugs <set>", "planted sets to turn on: b (detector set, default), f, on (both) or off")
  .option("--app <name>", "demo app: buggy-shop (default), buggy-ledger or market")
  .action(async (opts: Record<string, unknown>) => {
    const { loadBugs, scoreFindings, formatEval, startShop, loadFunctional, scoreFunctional, formatFunctional } = await import("@gremlin/engine");
    const app = String(opts.app ?? "buggy-shop");
    if (!["buggy-shop", "buggy-ledger", "market"].includes(app)) throw new Error("--app must be buggy-shop, buggy-ledger or market");
    // market has a single sealed set: its bug switch takes on or off only.
    if (app === "market" && !["on", "off"].includes(String(opts.bugs ?? "on").toLowerCase())) throw new Error("market takes --bugs on or off");
    const bugSet = String(opts.bugs ?? (app === "market" ? "on" : "b")).toLowerCase();
    if (!["b", "f", "on", "off"].includes(bugSet)) throw new Error("--bugs must be b, f, on or off");
    const modes = String(opts.mode ?? "explore,mission,chaos,soak")
      .split(",")
      .map((m) => m.trim())
      .filter((m): m is ModeName => VALID_MODES.includes(m as ModeName));
    if (!modes.length) throw new Error("Choose supported modes.");
    const shop = await startShop(4399, bugSet as "b" | "f" | "on" | "off", app);
    console.log(`${app} started at ${shop.url} (bugs: ${bugSet})`);
    try {
      const config: RunConfig = {
        url: shop.url,
        modes,
        budgets: defaultBudgets({
          steps: Number(opts.steps ?? 250),
          timeMs: parseDuration(String(opts.time ?? "5m")),
          modelCalls: Number(opts.llmCalls ?? 400),
        }),
        // The demo app allows "Place order" (PRD 17); this is the one place the safety
        // default is lifted on purpose, and it is called out in the demo.
        allowDestructive: true,
        allowedOrigins: [new URL(shop.url).origin],
        headed: Boolean(opts.headed),
        vision: process.env.GREMLIN_VISION === "on",
      };
      const cwd = process.cwd();
      const baseDir = defaultBaseDir(cwd);
      const store = RunStore.newRun(baseDir);
      fs.mkdirSync(path.join(baseDir, "cache"), { recursive: true });
      const brain = createBrain({ totalCalls: config.budgets.modelCalls, cacheDir: path.join(baseDir, "cache") });
      const engine = new Engine({
        config,
        store,
        brain,
        verify: (spec, end) => verifyRepro(spec, 3, end),
        target: (emit) =>
          createWebTarget({
            storeDir: store.root,
            writeSurface: (id: string, text: string) => store.writeText(path.join("surfaces", `${id}.txt`), text),
            emit,
          }),
        onEvent: (event) => {
          if (event.type === "log") console.log(redact(String(event.message)));
        },
      });
      const result = await engine.run();
      const functional = scoreFunctional(loadFunctional(app), result.findings);
      if (bugSet === "f" || bugSet === "on") console.log(formatFunctional(app, functional.rows, functional.confirmed));
      if (bugSet === "off") console.log(`\nClean app: ${functional.confirmed} confirmed property finding(s) (target 0)`);
      const bugs = app === "buggy-shop" && (bugSet === "b" || bugSet === "on") ? loadBugs() : [];
      const { rows, unexpected } = scoreFindings(bugs, result.findings);
      const found = rows.filter((r) => r.found).length;
      if (bugs.length) console.log(
        formatEval({
          recall: found / bugs.length,
          found,
          total: bugs.length,
          rows,
          unexpected,
          durationMs: result.durationMs,
          modelCalls: brain.budget().used,
          steps: result.steps,
        }),
      );
      if (!bugs.length) {
        console.log(`\nRun: ${(result.durationMs / 60000).toFixed(1)} min, ${result.steps} steps, ${brain.budget().used} model calls\nFindings:`);
        for (const f of result.findings) console.log(`  ${f.id}  ${f.status.padEnd(14)} ${f.category.padEnd(11)} ${f.title.slice(0, 80)}`);
      }
      const stats = precision(reviews(baseDir, new URL(shop.url).origin));
      console.log(stats.precision == null ? "No binary verdicts yet for this app." :
        "Reviewed precision: " + Math.round(stats.precision * 100) + "% across " + stats.reviewed + " verdicts");
      for (const [name, score] of Object.entries(stats.byDetector)) console.log(name, Math.round((score ?? 0)*100) + "%");
      console.log(`\nRun folder: ${store.root}`);
    } finally {
      shop.stop();
    }
  });

program
  .command("mcp")
  .description("Start the MCP server on stdio, so a coding agent can use Gremlin")
  .action(async () => {
    await startMcpServer(defaultBaseDir(process.cwd()));
  });

program
  .command("doctor")
  .description("Check Node, the browser install and the Brain connection")
  .action(async () => {
    console.log("gremlin doctor\n");

    const nodeMajor = Number(process.version.slice(1).split(".")[0]);
    console.log(`Node: ${process.version} ${nodeMajor >= 22 ? "ok" : "too old (need 22+)"}`);

    // Browser install: try to find the Playwright Chromium.
    const msPlaywright = path.join(process.env.LOCALAPPDATA ?? "", "ms-playwright");
    const hasChromium = fs.existsSync(msPlaywright) && fs.readdirSync(msPlaywright).some((d) => d.startsWith("chromium"));
    console.log(`Chromium: ${hasChromium ? "installed" : "missing — run: npx playwright install chromium"}`);

    const probe = await checkBrainConnection();
    console.log("Brain adapter: " + probe.kind);
    console.log("GREMLIN_LLM_API_KEY: " + (probe.keySet ? "set" : "not set"));
    console.log(probe.ok ? "Brain connection: ok. Served by " + (probe.servedModel ?? "unknown") : probe.error);
    console.log(`Budgets: 250 steps, 5m, 400 model calls (defaults)`);
  });

program.parseAsync(process.argv).catch((err) => {
  console.error(redact(err instanceof Error ? err.message : String(err)));
  process.exit(1);
});
