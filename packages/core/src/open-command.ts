import path from "node:path";
import { pathToFileURL } from "node:url";

/**
 * How to open a web address or a local file in the user's browser, without a shell. cmd.exe
 * would parse &, | and ^ in the address, so a project folder or a stored address could run a
 * command (security audit, 21 Dec 2026). On Windows, url.dll's FileProtocolHandler opens it
 * with the default handler, as `start` did.
 */
export function openCommand(target: string, platform: NodeJS.Platform = process.platform): { command: string; args: string[] } {
  const href = /^https?:\/\//i.test(target) ? new URL(target).href : pathToFileURL(path.resolve(target)).href;
  if (platform === "win32") return { command: "rundll32.exe", args: ["url.dll,FileProtocolHandler", href] };
  return { command: platform === "darwin" ? "open" : "xdg-open", args: [href] };
}
