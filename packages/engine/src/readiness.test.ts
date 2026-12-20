/**
 * Health checks before a run (PRD §15.4): the backends are read from the project's dev server
 * config, matched to the URL by port, and probed; a backend that does not answer stops the run
 * with a message naming the file, the paths and the port to start.
 */

import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { appStartHint, backendStartHint, backendsFor, checkReadiness, findDevServers, likeliestApp } from "./readiness.js";

const cleanup: (() => void)[] = [];
afterEach(() => {
  for (const c of cleanup.splice(0)) c();
});

function project(files: Record<string, string>): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "gremlin-ready-"));
  cleanup.push(() => fs.rmSync(root, { recursive: true, force: true }));
  for (const [rel, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.writeFileSync(path.join(root, rel), text);
  }
  return root;
}

async function listen(): Promise<{ port: number; close: () => void }> {
  const server = http.createServer((_req, res) => res.end("ok"));
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  const close = () => server.close();
  cleanup.push(close);
  return { port: (server.address() as { port: number }).port, close };
}

/** A port nothing listens on: bind one, then free it. */
async function freePort(): Promise<number> {
  const { port, close } = await listen();
  close();
  return port;
}

const VOICE_ROUTER_STYLE = (backend: number, port = 5173) => `import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  server: {
    port: ${port},
    proxy: {
      "/health": "http://127.0.0.1:${backend}",
      "/v1": {
        target: "http://127.0.0.1:${backend}",
        ws: true
      }
    }
  }
});
`;

describe("finding the app's backends", () => {
  it("reads a Vite proxy in both forms, a Create React App proxy, and skips node_modules and remote targets", () => {
    const root = project({
      "web/vite.config.ts": VOICE_ROUTER_STYLE(3000),
      "docs/vite.config.ts": `export default { server: { port: 5174 }, base: "/docs/" }`,
      "admin/package.json": JSON.stringify({ name: "admin", proxy: "http://localhost:5000" }),
      "site/vite.config.js": `export default { server: { proxy: { "/api": "https://api.example.com" } } }`,
      "node_modules/x/vite.config.ts": VOICE_ROUTER_STYLE(9999),
    });
    const servers = findDevServers(root).sort((a, b) => a.file.localeCompare(b.file));
    expect(servers).toEqual([
      { file: "admin/package.json", port: 3000, backends: [{ origin: "http://localhost:5000", paths: ["/"] }] },
      { file: "docs/vite.config.ts", port: 5174, backends: [] },
      { file: "site/vite.config.js", port: 5173, backends: [] },
      { file: "web/vite.config.ts", port: 5173, backends: [{ origin: "http://127.0.0.1:3000", paths: ["/health", "/v1"] }] },
    ]);
    expect(backendsFor(root, "http://localhost:5173/")).toEqual([{ origin: "http://127.0.0.1:3000", paths: ["/health", "/v1"], file: "web/vite.config.ts" }]);
    // Testing the backend itself, or a page on another port: nothing behind it to check.
    expect(backendsFor(root, "http://127.0.0.1:3100/")).toEqual([]);
  });
});

describe("the commands that start them", () => {
  it("finds the dev server's own script and the backend's script in the project folder, never a build or a frontend", () => {
    const root = project({
      "package.json": JSON.stringify({ scripts: { dev: "tsx watch src/server.ts", "dev:api": "tsx watch src/server.ts", "dev:web": "npm --prefix web run dev", build: "tsc", start: "node dist/server.js" } }),
      "web/vite.config.ts": VOICE_ROUTER_STYLE(3000),
      "web/package.json": JSON.stringify({ scripts: { build: "tsc -b && vite build", preview: "vite preview", dev: "vite" } }),
      "site/vite.config.ts": "export default {}",
      "site/package.json": JSON.stringify({ scripts: { build: "vite build" } }),
    });
    const [site, web] = findDevServers(root).sort((a, b) => a.file.localeCompare(b.file));
    expect(appStartHint(root, web!)).toEqual({ command: "npm run dev", cwd: path.join(root, "web") });
    expect(backendStartHint(root, web!)).toEqual({ command: "npm run dev:api", cwd: root });
    // No script that starts the site: the agent reads the scripts itself.
    expect(appStartHint(root, site!)).toBeNull();
  });

  it("suggests the app over the docs when nothing chose an address yet", () => {
    const root = project({ "docs/vite.config.ts": VOICE_ROUTER_STYLE(3000, 5174), "web/vite.config.ts": VOICE_ROUTER_STYLE(3000) });
    expect(likeliestApp(findDevServers(root))?.file).toBe("web/vite.config.ts");
    expect(likeliestApp([])).toBeNull();
  });

  it("skips a root script that starts the frontend when the app is at the root", () => {
    const root = project({
      "vite.config.ts": VOICE_ROUTER_STYLE(4000),
      "package.json": JSON.stringify({ scripts: { dev: "vite", start: "vite preview" } }),
      "server/package.json": JSON.stringify({ scripts: { dev: "nodemon index.js" } }),
    });
    const [app] = findDevServers(root);
    expect(appStartHint(root, app!)).toEqual({ command: "npm run dev", cwd: root });
    expect(backendStartHint(root, app!)).toEqual({ command: "npm run dev", cwd: path.join(root, "server") });
  });
});

describe("checking readiness before a run", () => {
  it("passes when the page and its backend answer", async () => {
    const app = await listen();
    const backend = await listen();
    const root = project({ "web/vite.config.ts": VOICE_ROUTER_STYLE(backend.port, app.port) });
    expect(await checkReadiness(`http://127.0.0.1:${app.port}/`, root)).toEqual([]);
  });

  it("names the backend to start when it does not answer, and the dev server when the page does not", async () => {
    const app = await listen();
    const down = await freePort();
    const root = project({ "web/vite.config.ts": VOICE_ROUTER_STYLE(down, app.port) });
    expect(await checkReadiness(`http://127.0.0.1:${app.port}/`, root)).toEqual([
      {
        what: "backend",
        message: `The app's backend at http://127.0.0.1:${down} does not answer (web/vite.config.ts sends /health, /v1 there). Start it so it listens on port ${down}, then try again.`,
      },
    ]);
    const nothing = await freePort();
    const problems = await checkReadiness(`http://127.0.0.1:${nothing}/`, project({}));
    expect(problems).toEqual([{ what: "app", message: `Nothing answers at http://127.0.0.1:${nothing}/. Start the app's dev server, then try again.` }]);
  });

  it("notices another app holding the backend's port: its health path is 404 there", async () => {
    const app = await listen();
    const other = http.createServer((_req, res) => {
      res.statusCode = 404;
      res.end("<html>another app</html>");
    });
    await new Promise<void>((r) => other.listen(0, "127.0.0.1", () => r()));
    cleanup.push(() => other.close());
    const port = (other.address() as { port: number }).port;
    const root = project({ "web/vite.config.ts": VOICE_ROUTER_STYLE(port, app.port) });
    const [problem] = await checkReadiness(`http://127.0.0.1:${app.port}/`, root);
    expect(problem?.what).toBe("backend");
    expect(problem?.message).toContain(`Something answers on port ${port}, but not as this app's backend: GET http://127.0.0.1:${port}/health is 404`);
  });
});
