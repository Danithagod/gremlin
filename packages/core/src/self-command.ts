import os from "node:os";
import path from "node:path";

/**
 * How another program (OpenCode) or the user starts this same Gremlin. A checkout or a global
 * install is named by its absolute path, so no package name is looked up anywhere. An install
 * inside one project, or in npx's temporary cache, is named by its exact published version
 * through npx, which uses that install when it matches (security audit, 21 Dec 2026).
 */
export function selfCommand(
  script: string,
  version: string,
  { execPath = process.execPath, appData = process.env.APPDATA, home = os.homedir() }: { execPath?: string; appData?: string; home?: string } = {},
): { argv: string[]; user: string } {
  const inModules = script.split(/[\\/]/).includes("node_modules");
  const globalRoots = [
    appData ? path.join(appData, "npm", "node_modules") : "",
    path.resolve(path.dirname(execPath), "..", "lib", "node_modules"),
    path.join(home, ".bun", "install", "global", "node_modules"),
  ].filter(Boolean);
  const lower = path.resolve(script).toLowerCase();
  const global = globalRoots.some((root) => lower.startsWith((path.resolve(root) + path.sep).toLowerCase()));
  if (global) return { argv: [execPath, script], user: "gremlin" };
  if (!inModules) {
    const argv = [execPath, script];
    return { argv, user: argv.map((a) => shellQuote(a)).join(" ") };
  }
  return { argv: ["npx", "-y", `gremlin-tester@${version}`], user: "npx gremlin-tester" };
}

/** Quote one argument for the shell that runs a command string (cmd.exe on Windows, sh elsewhere). */
export function shellQuote(arg: string, platform: NodeJS.Platform = process.platform): string {
  if (/^[A-Za-z0-9_\-.:\\/@=,+]+$/.test(arg)) return arg;
  // Windows paths cannot hold a double quote; inside quotes cmd.exe treats & | ^ < > as text.
  if (platform === "win32") return `"${arg.replace(/"/g, "")}"`;
  return `'${arg.replace(/'/g, `'\\''`)}'`;
}
