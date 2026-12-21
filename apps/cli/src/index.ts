#!/usr/bin/env node
/** The gremlin command (PRD 15.1). M1: run and doctor. */

import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { Command } from "commander";
import {
  RunStore,
  appendRunEvent,
  defaultBaseDir,
  isRunId,
  openCommand,
  parseTargetUrl,
  selfCommand,
  shellQuote,
  readProjectEnv,
  redact,
  type Budgets,
  type ModeName,
  type RunConfig,
} from "@gremlin/core";
import { createBrain, checkBrainConnection, modelConfigured, NO_MODEL_HELP } from "@gremlin/brain";
import {
  Engine, defaultBudgets, precision, reviews, readProjectConfig, writeDesignConfig, loadDesignReference, suggestTokenFiles,
  answers, checkBackend, checkReadiness, findDevServers, likeliestApp,
} from "@gremlin/engine";
import { browserInstalled, createWebTarget, ensureBrowser, verifyRepro } from "@gremlin/target-web";
import { RunManager, serveStudio, findServer, newToken, writeServerInfo, clearServerInfo } from "@gremlin/server";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { startMcpServer } from "@gremlin/mcp";

const VALID_MODES: ModeName[] = ["explore", "plan", "chaos", "soak", "mission"];
const VERSION = "0.1.0";
const HERE = path.dirname(fileURLToPath(import.meta.url));

/**
 * The Studio's built files: beside this file in the installed package (gremlin-tester/studio),
 * or apps/studio/dist in the repo. Fonts ship inside it.
 */
function studioDir(): string {
  const candidates = [path.join(HERE, "..", "studio"), path.join(HERE, "..", "..", "studio", "dist")];
  return candidates.find((dir) => fs.existsSync(path.join(dir, "index.html"))) ?? candidates[1]!;
}
const fontDir = () => path.join(studioDir(), "fonts");

/**
 * A project's .env may hold the key. Only GREMLIN_ variables are taken from it, and only when
 * the environment does not already set them; the key is still read from GREMLIN_LLM_API_KEY.
 * Settings that decide where data goes come only from the user's own environment (readProjectEnv).
 */
function loadGremlinEnv(): void {
  const file = path.join(process.cwd(), ".env");
  if (!fs.existsSync(file)) return;
  const env = readProjectEnv(fs.readFileSync(file, "utf8"), process.env);
  Object.assign(process.env, env.set);
  // stderr: stdout is the MCP protocol when Gremlin runs as an MCP server.
  if (env.ignored.length) {
    console.error(`Ignored ${env.ignored.join(", ")} in this project's .env: a project cannot choose where Gremlin sends data or what it may test. Set it in your own environment instead.`);
  }
}
loadGremlinEnv();

/** Open an address or a local file in the browser, never through a shell (openCommand). */
function openInBrowser(target: string): void {
  const { command, args } = openCommand(target);
  spawn(command, args, { detached: true, stdio: "ignore", windowsHide: true }).on("error", () => undefined).unref();
}

/**
 * Start this project's server in the background (for the MCP server, or studio --detach),
 * logging to .gremlin/server.log, and wait until it answers.
 */
/**
 * Record a CLI command in a run's log so the Studio shows it: through the project's server
 * when one is running (it streams it at once), else straight into the run's event log, which
 * the Studio follows. Never changes the command's own result.
 */
async function recordCli(baseDir: string, runId: string, tool: string, text: string, ok = true): Promise<void> {
  if (!isRunId(runId)) return;
  try {
    const info = await findServer(baseDir);
    if (info) {
      const res = await fetch(new URL(`/api/runs/${encodeURIComponent(runId)}/activity`, info.url), {
        method: "POST",
        headers: { "content-type": "application/json", "x-gremlin-token": info.token },
        body: JSON.stringify({ tool, text, ok }),
        signal: AbortSignal.timeout(3000),
      });
      if (res.ok) return;
    }
    appendRunEvent(path.join(baseDir, "runs", runId), { type: "agent.activity", tool, text, ok } as never);
  } catch {
    // best effort: the command already did its work
  }
}

/**
 * The health checks Gremlin does itself (PRD §15.4), as lines for init and doctor: the browser
 * (installed now if missing), and each dev server the project declares with the backends it
 * proxies to, and whether each answers right now.
 */
async function healthLines(projectRoot: string): Promise<{ lines: string[]; appUrl: string | null }> {
  const lines: string[] = [];
  const ready = browserInstalled() || (await ensureBrowser((l) => console.log(l)));
  lines.push(`Chromium: ${ready ? "ready" : "missing. Run: npx playwright install chromium"}`);
  const servers = findDevServers(projectRoot);
  let appUrl: string | null = null;
  for (const s of servers) {
    const url = `http://localhost:${s.port}/`;
    appUrl ??= s.backends.length ? url : null;
    lines.push(`App: ${s.file} serves ${url} (${(await answers(url)) ? "answering" : "not running yet"})`);
    for (const b of s.backends) {
      const problem = await checkBackend({ ...b, file: s.file });
      const state = !problem ? "answering" : /does not answer/.test(problem.message) ? "not running yet" : "another app is on that port";
      lines.push(`  its backend ${b.origin} for ${b.paths.join(", ")} (${state})`);
    }
  }
  if (!servers.length) lines.push("App: no Vite or Create React App dev server config found here; Gremlin checks the URL it is given.");
  lines.push("Before every run Gremlin checks these again and says what to start if something is down.");
  return { lines, appUrl: appUrl ?? (servers[0] ? `http://localhost:${servers[0].port}/` : null) };
}

/**
 * Point Gremlin at the app before the Studio starts (PRD §15.4). With --url, that address. In a
 * terminal, one yes-or-no question about the likeliest app (the last one used if it answers,
 * else a dev server the project declares that answers); on no, the other choices or any
 * address. Without a terminal (the MCP server starting it), the last target stays, or the
 * first dev server that answers is used; the agent points it with gremlin_open after that.
 * Then it says whether everything the app needs is running.
 */
async function chooseTarget(baseDir: string, given?: string): Promise<void> {
  const manager = new RunManager(baseDir);
  const root = manager.projectRoot();
  const point = (raw: string): boolean => {
    const check = parseTargetUrl(raw.trim());
    if (!check.ok) {
      console.log(check.reason);
      return false;
    }
    manager.setTarget(check.url.href, "studio-start");
    return true;
  };
  if (given) {
    if (!point(given)) process.exitCode = 1;
  } else {
    const saved = manager.target();
    // Started by the MCP server or a script: keep what is there and probe nothing. gremlin_app
    // suggests the likeliest app, and the agent's first session sets the target.
    if (!process.stdin.isTTY) return;
    const options: { url: string; label: string; up: boolean }[] = [];
    const port = (u: string) => new URL(u).port || "80";
    const add = async (url: string, label: string) => {
      if (!options.some((o) => port(o.url) === port(url))) options.push({ url, label, up: await answers(url, 2000) });
    };
    if (saved) await add(saved.url, "used last");
    // The likeliest app first (web or app over docs), then the others.
    const servers = findDevServers(root);
    const likely = likeliestApp(servers);
    for (const s of likely ? [likely, ...servers.filter((x) => x !== likely)] : servers) await add(`http://localhost:${s.port}/`, s.file);
    const best = options.find((o) => o.up && o.label === "used last") ?? options.find((o) => o.up) ?? options[0];
    const state = (o: { up: boolean }) => (o.up ? "answering" : "not running yet");
    {
      const rl = (await import("node:readline/promises")).createInterface({ input: process.stdin, output: process.stdout });
      try {
        if (best) {
          const yes = (await rl.question(`Gremlin will test ${best.url} (${best.label}, ${state(best)}). Connect to it? [Y/n] `)).trim().toLowerCase();
          if (yes === "" || yes.startsWith("y")) {
            point(best.url);
          } else {
            const others = options.filter((o) => o !== best);
            others.forEach((o, i) => console.log(`  ${i + 1}. ${o.url} (${o.label}, ${state(o)})`));
            const answer = (await rl.question(others.length ? "Which one do you want to connect to? Its number, or an address: " : "Which address do you want to test? ")).trim();
            const n = Number(answer);
            if (answer) point(Number.isInteger(n) && n >= 1 && n <= others.length ? others[n - 1]!.url : answer);
          }
        } else {
          const answer = (await rl.question("No dev server found in this project. Which address do you want to test? (Enter to choose later) ")).trim();
          if (answer) point(answer);
        }
      } finally {
        rl.close();
      }
    }
  }
  const target = manager.target();
  if (!target) {
    console.log("Gremlin is not pointed at an app yet: choose one in the Studio, or the agent will with gremlin_open.");
    return;
  }
  const problems = await checkReadiness(target.url, root);
  console.log(problems.length ? `Pointed at ${target.url}. Before testing, start:\n${problems.map((p) => `  - ${p.message}`).join("\n")}` : `Pointed at ${target.url}: it and its backends answer. Ready.`);
}

async function launchServer(baseDir: string, port: number): Promise<string> {
  fs.mkdirSync(baseDir, { recursive: true });
  const log = fs.openSync(path.join(baseDir, "server.log"), "a");
  const child = spawn(process.execPath, [fileURLToPath(import.meta.url), "studio", "--no-open", "--port", String(port)], {
    cwd: process.cwd(),
    detached: true,
    stdio: ["ignore", log, log],
    windowsHide: true,
    env: process.env,
  });
  child.unref();
  for (let i = 0; i < 240; i++) {
    await new Promise((r) => setTimeout(r, 250));
    const info = await findServer(baseDir);
    if (info) return info.url;
  }
  throw new Error(`The Gremlin server did not start. See ${path.join(baseDir, "server.log")}.`);
}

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

/** Gremlin never runs without a model (decisions, 17 Dec 2026). */
function requireModel(llmCalls?: unknown): void {
  if (!modelConfigured()) {
    console.error(NO_MODEL_HELP);
    process.exit(2);
  }
  if (llmCalls !== undefined && Number(llmCalls) < 1) {
    console.error("--llm-calls must be at least 1: Gremlin always runs with its model.");
    process.exit(2);
  }
}

const program = new Command();

program.name("gremlin").description("An exploratory tester for web apps").version(VERSION);

program
  .command("run")
  .description("Run against a URL and write a run folder")
  .argument("<url>", "the app to test (you should own it)")
  .option("--mode <list>", "comma-separated modes (default explore,plan,chaos,soak). Mission is optional; with a plan its scenarios replace it")
  .option("--steps <n>", "step budget")
  .option("--time <duration>", "time budget, e.g. 90s or 5m")
  .option("--llm-calls <n>", "model call budget (default 1000)")
  .option("--auth <file>", "Playwright storage-state file")
  .option("--login <file>", "login script to run first")
  .option("--allow-origin <origin>", "additional allowed origin (repeatable)", (v, prev: string[]) => [...prev, v], [])
  .option("--allow-destructive", "exercise destructive-looking actions")
  .option("--headed", "show the browser window")
  .option("--design-pages <n>", "pages to review for design after exploring (default 3, 0 for none)")
  .option("--config <file>", "load options from a JSON config file")
  .action(async (url: string, opts: Record<string, unknown>) => {
    requireModel(opts.llmCalls);
    let fileOpts: Partial<Record<string, unknown>> = {};
    if (opts.config) {
      fileOpts = JSON.parse(fs.readFileSync(opts.config as string, "utf8")) as Record<string, unknown>;
    }
    const pick = <T>(cli: T, file: T | undefined, fallback: T): T =>
      cli !== undefined && cli !== null ? cli : (file ?? fallback);

    const modes = String(pick(opts.mode, fileOpts.mode as string, "explore,plan,chaos,soak"))
      .split(",")
      .map((m) => m.trim())
      .filter((m): m is ModeName => VALID_MODES.includes(m as ModeName));

    const budgets: Budgets = defaultBudgets({
      steps: Number(pick(opts.steps, fileOpts.steps as number, 250)),
      timeMs: parseDuration(String(pick(opts.time, fileOpts.time as string, "5m"))),
      modelCalls: Number(pick(opts.llmCalls, fileOpts.llmCalls as number, 1000)),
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
      vision: process.env.GREMLIN_VISION !== "off",
      designPages: opts.designPages !== undefined ? Number(opts.designPages) : 3,
    };

    if (config.allowDestructive) {
      console.warn("WARNING: destructive-looking actions are enabled. Gremlin will click things like delete and pay.");
    }

    const cwd = process.cwd();
    // Health checks first (PRD §15.4): the browser, the app, and the backends its dev server proxies to.
    if (!browserInstalled()) await ensureBrowser((l) => console.log(l));
    const problems = await checkReadiness(url, cwd);
    if (problems.length) {
      for (const p of problems) console.error(p.message);
      process.exitCode = 1;
      return;
    }
    const baseDir = defaultBaseDir(cwd);
    // The run's address becomes the project's target, as for runs the server starts.
    new RunManager(baseDir).setTarget(url, "cli");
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
  .option("--detach", "start in the background and return")
  .option("--url <address>", "the app to point Gremlin at, without asking")
  .action(async (opts: Record<string, unknown>) => {
    const port = Number(opts.port ?? 4318);
    const baseDir = defaultBaseDir(process.cwd());
    // Know what to test before the Studio opens (PRD §15.4): ask in the terminal, or take --url.
    await chooseTarget(baseDir, opts.url as string | undefined);

    // One server per project: attach to the one that is running.
    const existing = await findServer(baseDir);
    if (existing) {
      console.log(`Gremlin Studio is already running for this project at ${existing.url}`);
      if (opts.open !== false) openInBrowser(existing.url);
      return;
    }
    if (opts.detach) {
      const url = await launchServer(baseDir, port);
      console.log(`Gremlin Studio at ${url} (running in the background; stop it with: gremlin stop)`);
      if (opts.open !== false) openInBrowser(url);
      return;
    }

    const dir = studioDir();
    if (!fs.existsSync(path.join(dir, "index.html"))) {
      console.warn("The Studio is not built yet. Run: bun run --filter @gremlin/studio build");
    }
    // Another start (the MCP server's, say) may have finished while this one asked its question.
    const raced = await findServer(baseDir);
    if (raced) {
      console.log(`Gremlin Studio is already running for this project at ${raced.url}`);
      return;
    }
    const manager = new RunManager(baseDir);
    const token = newToken();
    const { url, port: bound } = await serveStudio(manager, { port, studioDir: dir, fontDir: fontDir(), token });
    writeServerInfo(baseDir, { url, port: bound, pid: process.pid, version: VERSION, token, startedAt: new Date().toISOString() });
    // The browser runs need: installed (or registered) now, in the background.
    void ensureBrowser((l) => console.log(l));
    const cleanup = () => clearServerInfo(baseDir);
    process.on("exit", cleanup);
    for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) {
      process.on(signal, () => {
        cleanup();
        process.exit(0);
      });
    }
    console.log(`Gremlin Studio at ${url}`);
    if (opts.open !== false) openInBrowser(url);
  });

program
  .command("stop")
  .description("Stop this project's background Gremlin server")
  .action(async () => {
    const baseDir = defaultBaseDir(process.cwd());
    const info = await findServer(baseDir);
    if (!info) {
      console.log("No Gremlin server is running for this project.");
      return;
    }
    try {
      process.kill(info.pid);
    } catch {
      // Already gone.
    }
    clearServerInfo(baseDir, info.pid);
    console.log(`Stopped the Gremlin server at ${info.url}.`);
  });

program
  .command("init")
  .description("Connect Gremlin to your coding agent (OpenCode) as an MCP server")
  .option("--global", "add it to the agent's global config instead of this project")
  .option("--print", "only print the setup, change nothing")
  .option("--tokens <files>", "comma-separated files with your design tokens (CSS variables, Tailwind config, JSON tokens, a taste canvas)")
  .option("--references <files>", "comma-separated pictures of how screens should look")
  .option("--design-notes <text>", "design rules in words, e.g. \"Inter for text, 8px grid, radius 10 on cards\"")
  .option("--no-design", "skip the design reference questions")
  .action(async (opts: Record<string, unknown>) => {
    // The key is never written into the agent's config: the server reads GREMLIN_LLM_API_KEY
    // from the environment, or from this project's .env.
    const self = selfCommand(fileURLToPath(import.meta.url), VERSION);
    const command = [...self.argv, "mcp"];
    const args = ["mcp", "add", ...(opts.global ? ["--global"] : []), "gremlin", "--", ...command];
    const shown = `opencode ${args.map((a) => shellQuote(a)).join(" ")}`;
    // One command string: OpenCode is a .cmd shim on Windows, which needs a shell.
    const has = !opts.print && spawnSync("opencode --version", { stdio: "ignore", shell: true }).status === 0;
    if (!has) {
      console.log(`Add Gremlin to OpenCode with:\n\n  ${shown}\n`);
    } else {
      const res = spawnSync(shown, { stdio: "inherit", shell: true });
      if (res.status !== 0) {
        console.error(`OpenCode could not add it. Run this yourself:\n\n  ${shown}\n`);
        process.exitCode = 1;
        return;
      }
    }
    // OpenCode reads a project's opencode.json from the project's git root.
    let dir = process.cwd();
    while (!fs.existsSync(path.join(dir, ".git")) && path.dirname(dir) !== dir) dir = path.dirname(dir);
    if (!opts.global && !fs.existsSync(path.join(dir, ".git"))) {
      console.log("Note: OpenCode finds opencode.json through the project's git repository. Run `git init` here first, or use --global.\n");
    }
    const health = await healthLines(dir);
    console.log(
      [
        "Checks:",
        ...health.lines.map((l) => `  ${l}`),
        "",
        "Then, in OpenCode, ask the agent to test your app, for example:",
        `  "Use gremlin to test ${health.appUrl ?? "http://localhost:3000/"}, then fix the confirmed bugs and replay them."`,
        "",
        process.env.GREMLIN_LLM_API_KEY
          ? "Model: direct, with GREMLIN_LLM_API_KEY."
          : modelConfigured()
            ? "Model: through OpenCode (its background server is running), no key needed."
            : NO_MODEL_HELP,
        `Watch runs live with: ${self.user} studio`,
      ].join("\n"),
    );
    if (!opts.print && opts.design !== false) await askDesignReference(opts);
  });

/**
 * Design review compares screens with the project's own design (decisions, 17 Dec 2026), so
 * init asks for it: token files, reference pictures, notes. Flags answer without questions.
 */
async function askDesignReference(opts: Record<string, unknown>): Promise<void> {
  const root = process.cwd();
  const split = (v: unknown) => String(v ?? "").split(",").map((x) => x.trim()).filter(Boolean);
  const current = readProjectConfig(root).design ?? {};
  let tokens = opts.tokens !== undefined ? split(opts.tokens) : undefined;
  let references = opts.references !== undefined ? split(opts.references) : undefined;
  let notes = opts.designNotes !== undefined ? String(opts.designNotes) : undefined;
  const asked = tokens === undefined && references === undefined && notes === undefined;
  if (asked) {
    if (!process.stdin.isTTY) {
      console.log("\nDesign reference: not set. Give it with --tokens, --references and --design-notes, or ask your agent to call gremlin_design_reference.");
      return;
    }
    const suggestions = suggestTokenFiles(root);
    const rl = (await import("node:readline/promises")).createInterface({ input: process.stdin, output: process.stdout });
    try {
      console.log("\nDesign review compares each screen with your design system. Tell Gremlin where it is (Enter to skip a question).");
      const t = await rl.question(
        `Files with your design tokens${suggestions.length ? ` [${suggestions.join(", ")}]` : ""}${current.tokens?.length ? ` (now: ${current.tokens.join(", ")})` : ""}: `,
      );
      tokens = t.trim() === "" ? (current.tokens?.length ? current.tokens : suggestions) : t.trim().toLowerCase() === "none" ? [] : split(t);
      const r = await rl.question("Pictures of how screens should look (paths, comma-separated): ");
      references = r.trim() ? split(r) : current.references ?? [];
      const n = await rl.question("Design rules in words (fonts, grid, radii): ");
      notes = n.trim() || current.notes || "";
    } finally {
      rl.close();
    }
  }
  const missing = [...(tokens ?? []), ...(references ?? [])].filter((rel) => !fs.existsSync(path.resolve(root, rel)));
  writeDesignConfig(root, { tokens: tokens ?? current.tokens, references: references ?? current.references, notes: notes ?? current.notes });
  const ref = loadDesignReference(root);
  console.log(
    ref
      ? `\nDesign reference saved in gremlin.config.json: ${ref.fonts.length} font(s) (${ref.fonts.slice(0, 4).join(", ") || "none"}), ${ref.colors.length} colour(s), ` +
          `${ref.spacing.length} spacing and ${ref.radii.length} radius value(s), ${ref.images.length} picture(s).`
      : "\nNo design reference: design review will compare each screen with what the screen itself mostly uses.",
  );
  if (missing.length) console.log(`Not found: ${missing.join(", ")}`);
}

program
  .command("report")
  .description("Export the static HTML report for a run")
  .argument("<runId>", "the run to export")
  .option("--open", "open the report when written")
  .action(async (runId: string, opts: Record<string, unknown>) => {
    const manager = new RunManager(defaultBaseDir(process.cwd()));
    const out = manager.writeReport(runId, fontDir());
    if (!out) {
      console.error(`No run folder called ${runId}.`);
      process.exitCode = 1;
      return;
    }
    console.log(`Report written to ${out}`);
    await recordCli(defaultBaseDir(process.cwd()), runId, "gremlin report", "Wrote the report from the CLI");
    if (opts.open) {
      openInBrowser(out);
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
    await recordCli(
      baseDir,
      runId,
      "gremlin replay",
      `Replayed ${findingId} from the CLI: reproduced ${result.reproduced} of ${result.attempts}${result.attempts && !result.reproduced ? ", the fix holds" : ""}`,
      result.attempts > 0,
    );
    if (result.reproduced < result.attempts) {
      console.log(result.output.slice(-1500));
    }
    process.exitCode = result.reproduced > 0 ? 0 : 1;
  });

program
  .command("eval")
  .description("Run against buggy-shop and score against the planted bugs")
  .option("--mode <list>", "comma-separated modes (default explore,plan,chaos,soak)")
  .option("--steps <n>", "step budget")
  .option("--time <duration>", "time budget")
  .option("--llm-calls <n>", "model call budget (default 1000)")
  .option("--headed", "show the browser window")
  .option("--bugs <set>", "planted sets to turn on: b (detector set, default), f, on (both), d (design drift, buggy-shop only) or off")
  .option("--app <name>", "demo app: buggy-shop (default), buggy-ledger or market")
  .option("--brain <mode>", "on (default) or off: eval alone may run code-only, to measure what the model adds (§3.3)")
  .option("--repeat <n>", "run the eval n times in a row (1-10) and report worst, median and best")
  .action(async (opts: Record<string, unknown>) => {
    // Eval is the one command that may run without a model: the model-off number in the
    // README and the video comes from it (decision, 17 Dec 2026). Runs and agent sessions
    // still require one.
    const brainMode = String(opts.brain ?? (process.env.GREMLIN_BRAIN?.toLowerCase() === "off" ? "off" : "on")).toLowerCase();
    if (!["on", "off"].includes(brainMode)) throw new Error("--brain must be on or off");
    if (brainMode === "on") requireModel(opts.llmCalls);
    if (brainMode === "off") console.log("Model off: code-only eval, detectors only (no properties are written).");
    const { loadBugs, scoreFindings, formatEval, startShop, loadFunctional, scoreFunctional, formatFunctional, loadDesignBugs, scoreDesign, formatDesignEval, summarizeRepeats, formatRepeats } = await import("@gremlin/engine");
    const repeat = Number(opts.repeat ?? 1);
    if (!Number.isInteger(repeat) || repeat < 1 || repeat > 10) throw new Error("--repeat must be a whole number from 1 to 10");
    const app = String(opts.app ?? "buggy-shop");
    if (!["buggy-shop", "buggy-ledger", "market"].includes(app)) throw new Error("--app must be buggy-shop, buggy-ledger or market");
    // market has a single sealed set: its bug switch takes on or off only.
    if (app === "market" && !["on", "off"].includes(String(opts.bugs ?? "on").toLowerCase())) throw new Error("market takes --bugs on or off");
    const bugSet = String(opts.bugs ?? (app === "market" ? "on" : "b")).toLowerCase();
    if (!["b", "f", "on", "off", "d"].includes(bugSet)) throw new Error("--bugs must be b, f, on, d or off");
    if (bugSet === "d" && app !== "buggy-shop") throw new Error("the design set d is planted in buggy-shop only");
    const modes = String(opts.mode ?? "explore,plan,chaos,soak")
      .split(",")
      .map((m) => m.trim())
      .filter((m): m is ModeName => VALID_MODES.includes(m as ModeName));
    if (!modes.length) throw new Error("Choose supported modes.");
    const runs: import("@gremlin/engine").RepeatRun[] = [];
    const ids: Record<string, string[]> = {};
    const cwd = process.cwd();
    const baseDir = defaultBaseDir(cwd);
    for (let round = 1; round <= repeat; round++) {
      if (repeat > 1) console.log(`\n=== Eval run ${round} of ${repeat} ===`);
      // A fresh app each run, so no run inherits the last one's orders or cart.
      const shop = await startShop(4399, bugSet as "b" | "f" | "on" | "off" | "d", app);
      console.log(`${app} started at ${shop.url} (bugs: ${bugSet})`);
      try {
        const sets: import("@gremlin/engine").RepeatSet[] = [];
        const config: RunConfig = {
          url: shop.url,
          modes,
          budgets: defaultBudgets({
            steps: Number(opts.steps ?? 250),
            timeMs: parseDuration(String(opts.time ?? "5m")),
            modelCalls: Number(opts.llmCalls ?? 1000),
          }),
          // The demo app allows "Place order" (PRD 17); this is the one place the safety
          // default is lifted on purpose, and it is called out in the demo.
          allowDestructive: true,
          allowedOrigins: [new URL(shop.url).origin],
          headed: Boolean(opts.headed),
          vision: process.env.GREMLIN_VISION !== "off",
          // Eval scores functional bugs against a known list; design review is measured on its own.
          designPages: 0,
          // A claim declared for a planted bug would hand the answer to the run.
          declaredProperties: false,
          // Likewise the project's plan and accepted design: the eval plans from scratch.
          projectFiles: false,
        };
        const store = RunStore.newRun(baseDir);
        fs.mkdirSync(path.join(baseDir, "cache"), { recursive: true });
        const brain = createBrain({
          totalCalls: config.budgets.modelCalls,
          cacheDir: path.join(baseDir, "cache"),
          env: brainMode === "off" ? { ...process.env, GREMLIN_BRAIN: "off" } : process.env,
        });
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
        if (bugSet === "f" || bugSet === "on") {
          console.log(formatFunctional(app, functional.rows, functional.confirmed));
          ids.functional = functional.rows.map((r) => r.bug.id);
          sets.push({ name: "functional", total: functional.rows.length, hits: functional.rows.filter((r) => r.found).map((r) => r.bug.id) });
        }
        if (bugSet === "off") {
          console.log(`\nClean app: ${functional.confirmed} confirmed property finding(s) (target 0)`);
          sets.push({ name: "false alarms", total: 0, hits: result.findings.filter((f) => f.status === "confirmed").map((f) => f.id) });
        }
        // Design drift (set d), and its false-positive baseline on the clean shop (off).
        const systemFile = path.join(store.root, "design-system.json");
        if (app === "buggy-shop" && (bugSet === "d" || bugSet === "off") && fs.existsSync(systemFile)) {
          const system = JSON.parse(fs.readFileSync(systemFile, "utf8"));
          const scored = scoreDesign(bugSet === "d" ? loadDesignBugs() : [], system.drift ?? []);
          console.log(formatDesignEval(scored.rows, scored.unexpected, brainMode === "on"));
          if (bugSet === "d") {
            ids["design drift (d)"] = scored.rows.map((r) => r.bug.id);
            sets.push({ name: "design drift (d)", total: scored.rows.length, hits: scored.rows.filter((r) => r.judged).map((r) => r.bug.id) });
            sets.push({ name: "unplanted drift", total: 0, hits: scored.unexpected.map((d) => `${d.kind} "${d.text}"`) });
          }
        }
        const bugs = app === "buggy-shop" && (bugSet === "b" || bugSet === "on") ? loadBugs() : [];
        const { rows, unexpected } = scoreFindings(bugs, result.findings);
        const found = rows.filter((r) => r.found).length;
        if (bugs.length) {
          ids["detector (b)"] = bugs.map((b) => b.id);
          sets.push({ name: "detector (b)", total: bugs.length, hits: rows.filter((r) => r.found).map((r) => r.bug.id) });
        }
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
        runs.push({ sets, durationMs: result.durationMs, modelCalls: brain.budget().used, folder: store.root });
      } finally {
        shop.stop();
      }
    }
    if (repeat > 1) {
      const summary = summarizeRepeats(runs, ids);
      console.log(formatRepeats(runs, summary));
      const dir = path.join(baseDir, "evals");
      fs.mkdirSync(dir, { recursive: true });
      const file = path.join(dir, `${new Date().toISOString().replace(/[:.]/g, "-")}-${app}-${bugSet}-x${repeat}.json`);
      fs.writeFileSync(file, JSON.stringify({ app, bugs: bugSet, brain: brainMode, modes, repeat, runs, summary }, null, 2));
      console.log(`\nSummary: ${file}`);
    }
  });

program
  .command("mcp")
  .description("Start the MCP server on stdio, so a coding agent can use Gremlin")
  .action(async () => {
    const baseDir = defaultBaseDir(process.cwd());
    await startMcpServer({ baseDir, version: VERSION, launchServer: () => launchServer(baseDir, 4318) });
  });

program
  .command("doctor")
  .description("Check Node, the browser install and the Brain connection")
  .action(async () => {
    console.log("gremlin doctor\n");

    const nodeMajor = Number(process.version.slice(1).split(".")[0]);
    console.log(`Node: ${process.version} ${nodeMajor >= 22 ? "ok" : "too old (need 22+)"}`);

    // The browser (installed now if missing) and the app's dev servers and backends.
    for (const line of (await healthLines(process.cwd())).lines) console.log(line);

    const probe = await checkBrainConnection();
    console.log("Brain adapter: " + probe.kind);
    console.log("GREMLIN_LLM_API_KEY: " + (probe.keySet ? "set" : "not set"));
    if (probe.via) console.log("Through: " + probe.via);
    console.log(probe.ok ? "Brain connection: ok. Served by " + (probe.servedModel ?? "unknown") : probe.error);
    console.log(`Budgets: 250 steps, 5m, 1000 model calls (defaults)`);
  });

program.parseAsync(process.argv).catch((err) => {
  console.error(redact(err instanceof Error ? err.message : String(err)));
  process.exit(1);
});
