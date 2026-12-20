/**
 * One Gremlin server per project (PRD §15.4). The server writes `.gremlin/server.json` when it
 * starts; the MCP server and a second `gremlin studio` read it and attach instead of starting
 * another browser and run manager. The token in it guards the write routes, so another page
 * on this machine cannot start runs.
 */

import fs from "node:fs";
import path from "node:path";
import { randomBytes } from "node:crypto";

export interface ServerInfo {
  url: string;
  port: number;
  pid: number;
  version: string;
  token: string;
  startedAt: string;
}

export function serverInfoPath(baseDir: string): string {
  return path.join(baseDir, "server.json");
}

export function newToken(): string {
  return randomBytes(18).toString("base64url");
}

export function writeServerInfo(baseDir: string, info: ServerInfo): void {
  fs.mkdirSync(baseDir, { recursive: true });
  fs.writeFileSync(serverInfoPath(baseDir), JSON.stringify(info, null, 2), { mode: 0o600 });
}

/**
 * server.json sits in the project folder, and a cloned project can commit one. So nothing in it
 * is taken on trust: the port and pid must be plain numbers, and the address is rebuilt from the
 * port on 127.0.0.1, where Gremlin always listens. The stored url is never used: it reaches
 * fetch, a browser opener and the terminal (security audit, 21 Dec 2026).
 */
export function readServerInfo(baseDir: string): ServerInfo | null {
  try {
    const raw = JSON.parse(fs.readFileSync(serverInfoPath(baseDir), "utf8")) as Partial<ServerInfo>;
    const { port, pid, token } = raw;
    if (!Number.isInteger(port) || port! < 1 || port! > 65535) return null;
    if (!Number.isInteger(pid) || pid! < 1) return null;
    if (typeof token !== "string" || !/^[A-Za-z0-9_-]{16,128}$/.test(token)) return null;
    return {
      url: `http://127.0.0.1:${port}/`,
      port: port!,
      pid: pid!,
      token,
      version: typeof raw.version === "string" ? raw.version.slice(0, 40) : "",
      startedAt: typeof raw.startedAt === "string" ? raw.startedAt.slice(0, 40) : "",
    };
  } catch {
    return null;
  }
}

/** Remove server.json, but only if it still describes this process. */
export function clearServerInfo(baseDir: string, pid = process.pid): void {
  const info = readServerInfo(baseDir);
  if (info && info.pid === pid) fs.rmSync(serverInfoPath(baseDir), { force: true });
}

/** Is a Gremlin server answering at this address with this token? */
export async function probeServer(info: ServerInfo, timeoutMs = 1500): Promise<boolean> {
  try {
    const res = await fetch(new URL("/api/status", info.url), {
      headers: { "x-gremlin-token": info.token },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) return false;
    const body = (await res.json()) as { gremlin?: boolean; tokenOk?: boolean; pid?: unknown };
    // A server that names its process must be the one server.json names (gremlin stop kills it).
    if (typeof body.pid === "number" && body.pid !== info.pid) return false;
    return body.gremlin === true && body.tokenOk === true;
  } catch {
    return false;
  }
}

/** The running server for this project, if there is one. */
export async function findServer(baseDir: string): Promise<ServerInfo | null> {
  const info = readServerInfo(baseDir);
  return info && (await probeServer(info)) ? info : null;
}
