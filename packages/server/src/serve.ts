/** Starts the Studio server on localhost. */

import { serve } from "@hono/node-server";
import { createApp } from "./app.js";
import type { RunManager } from "./run-manager.js";

export async function serveStudio(manager: RunManager, opts: { port: number; studioDir?: string; fontDir?: string }): Promise<{ url: string; close: () => void }> {
  const app = createApp(manager, { studioDir: opts.studioDir, fontDir: opts.fontDir });
  return new Promise((resolve) => {
    const server = serve({ fetch: app.fetch, port: opts.port, hostname: "127.0.0.1" }, (info) => {
      resolve({
        url: `http://127.0.0.1:${info.port}/`,
        close: () => server.close(),
      });
    });
  });
}
