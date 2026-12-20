/**
 * Is the app ready to test? Checked before every run and agent session (PRD §15.4): the page
 * must answer, and so must every local backend the app's dev server sends requests to. A run
 * against an app whose backend is down only finds that the backend is down, so Gremlin says
 * so up front, naming what to start, instead of producing findings about it.
 *
 * App-agnostic and deterministic: the backends are read from the project's own dev server
 * config (a Vite `server.proxy`, a Create React App `"proxy"`), never guessed. Only local
 * addresses are probed.
 */

import fs from "node:fs";
import path from "node:path";

/** A dev server found in the project: where it serves, and the local backends it proxies to. */
export interface DevServer {
  /** The config file, relative to the project */
  file: string;
  port: number;
  backends: Backend[];
}

export interface Backend {
  origin: string;
  /** The paths the dev server sends there, e.g. /api, /v1 */
  paths: string[];
}

export interface ReadinessProblem {
  what: "app" | "backend";
  message: string;
}

const LOCAL = /^https?:\/\/(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])(:\d+)?(\/|$)/i;
const SKIP = new Set(["node_modules", "dist", "build", "out", "coverage", "public", "static"]);
const VITE_CONFIG = /^vite\.config\.(ts|js|mjs|mts|cjs|cts)$/;

/** At most this many folders are read, so a project in an odd place (a home or temp folder) stays fast. */
const MAX_FOLDERS = 300;

/** How long a dev server may take to answer before it counts as down: Vite's first answers are slow. */
export const APP_TIMEOUT_MS = 8000;

/** Dev server config files in the project folder and two levels below it. */
function configFiles(root: string): string[] {
  const out: string[] = [];
  let folders = 0;
  const visit = (dir: string, depth: number) => {
    if (++folders > MAX_FOLDERS) return;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      if (e.isDirectory()) {
        if (depth < 2 && !SKIP.has(e.name) && !e.name.startsWith(".")) visit(path.join(dir, e.name), depth + 1);
      } else if (VITE_CONFIG.test(e.name) || e.name === "package.json") {
        out.push(path.join(dir, e.name));
      }
    }
  };
  visit(root, 0);
  return out;
}

/** The dev servers a project declares, with the local backends each one proxies to. */
export function findDevServers(projectRoot: string): DevServer[] {
  const servers: DevServer[] = [];
  for (const file of configFiles(projectRoot)) {
    let text: string;
    try {
      text = fs.readFileSync(file, "utf8");
    } catch {
      continue;
    }
    if (text.length > 200_000) continue;
    const entries: [string, string][] = [];
    let port: number;
    if (path.basename(file) === "package.json") {
      // Create React App: "proxy": "http://localhost:5000" sends unknown requests there.
      let pkg: { proxy?: unknown };
      try {
        pkg = JSON.parse(text) as { proxy?: unknown };
      } catch {
        continue;
      }
      if (typeof pkg.proxy !== "string") continue;
      port = 3000;
      entries.push(["/", pkg.proxy]);
    } else {
      // Vite serves on server.port (5173 by default) and proxies server.proxy entries:
      // "/api": "http://127.0.0.1:3000" or "/api": { target: "http://127.0.0.1:3000", ... }.
      const declared = /\bserver\s*:\s*\{[\s\S]*?\bport\s*:\s*(\d{2,5})/.exec(text);
      port = declared ? Number(declared[1]) : 5173;
      const proxy = /["'`](\/[^"'`\s]*)["'`]\s*:\s*(?:\{[^{}]*?\btarget\s*:\s*)?["'`](https?:\/\/[^"'`\s]+)["'`]/g;
      for (const m of text.matchAll(proxy)) entries.push([m[1]!, m[2]!]);
    }
    const byOrigin = new Map<string, Backend>();
    for (const [route, target] of entries) {
      if (!LOCAL.test(target)) continue;
      let origin: string;
      try {
        origin = new URL(target).origin.replace("//0.0.0.0", "//127.0.0.1");
      } catch {
        continue;
      }
      const backend = byOrigin.get(origin) ?? { origin, paths: [] };
      if (!backend.paths.includes(route)) backend.paths.push(route);
      byOrigin.set(origin, backend);
    }
    servers.push({ file: path.relative(projectRoot, file).split(path.sep).join("/"), port, backends: [...byOrigin.values()] });
  }
  // A package.json without "proxy" is not a dev server; keep Vite configs even without a proxy.
  return servers.filter((s) => s.backends.length || VITE_CONFIG.test(path.basename(s.file)));
}

/** The local backends behind the dev server that serves this URL (matched by port). */
export function backendsFor(projectRoot: string, url: string): (Backend & { file: string })[] {
  let target: URL;
  try {
    target = new URL(url);
  } catch {
    return [];
  }
  const port = Number(target.port || (target.protocol === "https:" ? 443 : 80));
  const out: (Backend & { file: string })[] = [];
  for (const server of findDevServers(projectRoot)) {
    if (server.port !== port) continue;
    for (const b of server.backends) {
      if (b.origin !== target.origin && !out.some((o) => o.origin === b.origin)) out.push({ ...b, file: server.file });
    }
  }
  return out;
}

/** The HTTP status at this address, or null when nothing answers. */
export async function probe(url: string, timeoutMs = 3000): Promise<number | null> {
  try {
    const res = await fetch(url, { redirect: "manual", signal: AbortSignal.timeout(timeoutMs) });
    await res.body?.cancel().catch(() => {});
    return res.status;
  } catch {
    return null;
  }
}

/** True when anything answers HTTP at this address (any status: it is up). */
export async function answers(url: string, timeoutMs = 3000): Promise<boolean> {
  return (await probe(url, timeoutMs)) !== null;
}

const HEALTH = /^\/(api\/)?(health|healthz|healthcheck|ready|readyz|livez|status|ping)\b/i;

/**
 * Check one backend: down, up, or up but not this app's backend (another app holds the port:
 * its health path, which the dev server proxies, is 404 there). Null when it is fine.
 */
export async function checkBackend(b: Backend & { file: string }): Promise<ReadinessProblem | null> {
  const health = b.paths.find((p) => HEALTH.test(p));
  const path = health ?? b.paths.find((p) => p !== "/") ?? "/";
  const status = await probe(b.origin + path);
  const port = new URL(b.origin).port || "80";
  if (status === null) {
    return {
      what: "backend",
      message: `The app's backend at ${b.origin} does not answer (${b.file} sends ${b.paths.join(", ")} there). Start it so it listens on port ${port}, then try again.`,
    };
  }
  if (health && status === 404) {
    return {
      what: "backend",
      message: `Something answers on port ${port}, but not as this app's backend: GET ${b.origin}${health} is 404 (${b.file} sends ${b.paths.join(", ")} there). Another app may be using port ${port}: stop it, start this app's backend there, then try again.`,
    };
  }
  return null;
}

/** What is not ready for a run against this URL; empty when the app and its backends answer. */
export async function checkReadiness(url: string, projectRoot: string): Promise<ReadinessProblem[]> {
  const problems: ReadinessProblem[] = [];
  const backends = backendsFor(projectRoot, url);
  // A Vite dev server can take seconds to answer its first requests while it bundles dependencies.
  const [appUp, ...checked] = await Promise.all([answers(url, APP_TIMEOUT_MS), ...backends.map((b) => checkBackend(b))]);
  if (!appUp) problems.push({ what: "app", message: `Nothing answers at ${url}. Start the app's dev server, then try again.` });
  for (const problem of checked) if (problem) problems.push(problem);
  return problems;
}

/** A command that starts a server, from the project's own package.json scripts. */
export interface StartHint {
  /** e.g. "npm run dev" */
  command: string;
  /** Absolute folder to run it in */
  cwd: string;
}

function scripts(folder: string): Record<string, string> {
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(folder, "package.json"), "utf8")) as { scripts?: Record<string, unknown> };
    return Object.fromEntries(Object.entries(pkg.scripts ?? {}).filter((e): e is [string, string] => typeof e[1] === "string"));
  } catch {
    return {};
  }
}

const FRONTEND = /\b(vite|react-scripts\s+start|next\s+dev|astro\s+dev|svelte-kit\s+dev|nuxt\s+dev)\b/;
const NOT_A_SERVER = /\b(build|preview|test|lint|check|typecheck|format)\b|--prefix|vitest/;

/** The script in a dev server's folder that starts it (`"dev": "vite"`), or null. */
export function appStartHint(projectRoot: string, server: DevServer): StartHint | null {
  const cwd = path.join(projectRoot, path.dirname(server.file));
  const found = Object.entries(scripts(cwd))
    .filter(([name, cmd]) => FRONTEND.test(cmd) && !NOT_A_SERVER.test(cmd) && !/build|preview|test/.test(name))
    .sort(([a], [b]) => (a === "dev" ? -1 : b === "dev" ? 1 : a === "start" ? -1 : b === "start" ? 1 : 0))[0];
  return found ? { command: `npm run ${found[0]}`, cwd } : null;
}

const BACKEND_NAMES = ["dev:api", "dev:server", "dev:backend", "api", "server", "backend", "dev", "start", "serve"];

/**
 * The script that likely starts a dev server's backend: in the project folder, the dev server's
 * parent folders, or a sibling folder named server, api or backend; a script with a backend name
 * that does not start the frontend or build anything. A guess: the agent checks it answers.
 */
export function backendStartHint(projectRoot: string, server: DevServer): StartHint | null {
  const appDir = path.join(projectRoot, path.dirname(server.file));
  const folders = [projectRoot, ...["server", "api", "backend"].map((f) => path.join(projectRoot, f))];
  for (let d = path.dirname(appDir); d.startsWith(projectRoot) && d !== projectRoot; d = path.dirname(d)) folders.unshift(d);
  for (const cwd of folders) {
    if (path.resolve(cwd) === path.resolve(appDir)) continue;
    const all = scripts(cwd);
    for (const name of BACKEND_NAMES) {
      const cmd = all[name];
      if (cmd && !FRONTEND.test(cmd) && !NOT_A_SERVER.test(cmd)) return { command: `npm run ${name}`, cwd };
    }
  }
  return null;
}

const MAIN = /^(web|app|client|frontend|ui|site|www)$/i;
const SIDE = /^(docs?|storybook|examples?|demos?|playground|sandbox)$/i;

/**
 * The dev server most likely to be the app, for a project Gremlin is not pointed at yet: one in a
 * folder like web or app over docs or examples, then the one with the most backends, then the
 * shallowest.
 */
export function likeliestApp(servers: DevServer[]): DevServer | null {
  const score = (s: DevServer) => {
    const parts = path.posix.dirname(s.file).split("/").filter((p) => p !== ".");
    const name = parts.at(-1) ?? "";
    return (MAIN.test(name) || parts.length === 0 ? 100 : 0) - (parts.some((p) => SIDE.test(p)) ? 100 : 0) + s.backends.length * 10 - parts.length;
  };
  return [...servers].sort((a, b) => score(b) - score(a))[0] ?? null;
}
