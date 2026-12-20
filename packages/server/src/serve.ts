/** Starts the Studio server on localhost. */

import net from "node:net";
import { serve } from "@hono/node-server";
import { createApp } from "./app.js";
import { AgentFeed } from "./agent-feed.js";
import type { RunManager } from "./run-manager.js";

export interface ServeOptions {
  port: number;
  studioDir?: string;
  fontDir?: string;
  /** Required on write routes when set (PRD §15.4) */
  token?: string;
  /** Try the next ports when this one is taken (another project's Gremlin, say). Default 10. */
  portTries?: number;
}

function listen(app: ReturnType<typeof createApp>, port: number): Promise<{ port: number; close: () => void }> {
  return new Promise((resolve, reject) => {
    const server = serve({ fetch: app.fetch, port, hostname: "127.0.0.1" }, (info) => {
      resolve({ port: info.port, close: () => server.close() });
    });
    server.once("error", reject);
  });
}

/**
 * Does something already answer on this port? Binding 127.0.0.1 can succeed on Windows while
 * another server listens on all interfaces, so try to connect first.
 */
function inUse(port: number): Promise<boolean> {
  const probe = (host: string) =>
    new Promise<boolean>((resolve) => {
      const socket = net.connect({ host, port });
      const done = (answer: boolean) => {
        socket.destroy();
        resolve(answer);
      };
      socket.setTimeout(300, () => done(false));
      socket.once("connect", () => done(true));
      socket.once("error", () => done(false));
    });
  return Promise.all([probe("127.0.0.1"), probe("::1")]).then((r) => r.some(Boolean));
}

export async function serveStudio(manager: RunManager, opts: ServeOptions): Promise<{ url: string; port: number; close: () => void }> {
  // The coding agent's session in this project, live (OpenCode's server, when it runs).
  const agent = new AgentFeed(manager.projectRoot());
  const app = createApp(manager, { studioDir: opts.studioDir, fontDir: opts.fontDir, token: opts.token, agent });
  const tries = Math.max(1, opts.portTries ?? 10);
  let lastError: unknown;
  for (let i = 0; i < tries; i++) {
    if (await inUse(opts.port + i)) continue;
    try {
      const { port, close } = await listen(app, opts.port + i);
      agent.start();
      return { url: `http://127.0.0.1:${port}/`, port, close: () => { agent.stop(); close(); } };
    } catch (err) {
      lastError = err;
      if ((err as NodeJS.ErrnoException).code !== "EADDRINUSE") throw err;
    }
  }
  throw lastError ?? new Error(`Ports ${opts.port} to ${opts.port + tries - 1} are all in use.`);
}
