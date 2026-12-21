import path from "node:path";
import { describe, expect, it } from "vitest";
import { selfCommand, shellQuote } from "./self-command.js";

const appData = path.resolve("/Users/u/AppData/Roaming");
const execPath = path.resolve("/Program Files/nodejs/node.exe");
const home = path.resolve("/Users/u");
const opts = { appData, execPath, home };

describe("selfCommand", () => {
  it("names a global install by its absolute path, never by a package name", () => {
    const script = path.join(appData, "npm", "node_modules", "gremlin-tester", "dist", "index.js");
    const cmd = selfCommand(script, "0.1.0", opts);
    expect(cmd.argv).toEqual([execPath, script]);
    expect(cmd.argv.join(" ")).not.toContain("npx");
    expect(cmd.user).toBe("gremlin");
  });

  it("names a checkout by its absolute path", () => {
    const script = path.resolve("/src/gremlin/apps/cli/dist/index.js");
    expect(selfCommand(script, "0.1.0", opts).argv).toEqual([execPath, script]);
  });

  it("pins the exact version through npx for a project install or npx's cache", () => {
    for (const script of [path.resolve("/work/app/node_modules/gremlin-tester/dist/index.js"), path.join(home, "AppData", "Local", "npm-cache", "_npx", "abc", "node_modules", "gremlin-tester", "dist", "index.js")]) {
      expect(selfCommand(script, "0.1.0", opts).argv).toEqual(["npx", "-y", "gremlin-tester@0.1.0"]);
    }
  });
});

describe("shellQuote", () => {
  it("leaves plain arguments alone and quotes the rest for the shell that runs them", () => {
    expect(shellQuote("mcp", "win32")).toBe("mcp");
    expect(shellQuote("C:\\Program Files\\nodejs\\node.exe", "win32")).toBe('"C:\\Program Files\\nodejs\\node.exe"');
    expect(shellQuote("C:\\Tom & Jerry\\x.js", "win32")).toBe('"C:\\Tom & Jerry\\x.js"');
    expect(shellQuote("/home/o'neil/x.js", "linux")).toBe("'/home/o'\\''neil/x.js'");
  });
});
