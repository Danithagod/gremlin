import { describe, expect, it } from "vitest";
import { openCommand } from "./open-command.js";

describe("openCommand", () => {
  it("never runs a shell on Windows, and passes one encoded address", () => {
    const { command, args } = openCommand("http://127.0.0.1:4318/", "win32");
    expect(command).toBe("rundll32.exe");
    expect(args).toEqual(["url.dll,FileProtocolHandler", "http://127.0.0.1:4318/"]);
  });

  it("turns a local file into a file: URL, spaces encoded, so it stays one argument", () => {
    const { args } = openCommand(process.platform === "win32" ? "C:\\Tom & Jerry\\report.html" : "/tmp/Tom & Jerry/report.html", "win32");
    expect(args[1]).toMatch(/^file:\/\/\/.*Tom%20&%20Jerry\/report\.html$/);
    expect(args[1]).not.toContain(" ");
  });

  it("uses open on macOS and xdg-open elsewhere", () => {
    expect(openCommand("https://example.com/a b", "darwin")).toEqual({ command: "open", args: ["https://example.com/a%20b"] });
    expect(openCommand("http://127.0.0.1:1/", "linux").command).toBe("xdg-open");
  });
});
