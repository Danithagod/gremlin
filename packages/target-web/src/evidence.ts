import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { redact } from "@gremlin/core";
import type { CDPSession, Page, Request } from "playwright";

/** Only store request metadata. Never persist headers, cookies, query strings or body data. */
export function publicUrl(raw: string): string {
  try {
    const u = new URL(raw);
    if (!["http:", "https:"].includes(u.protocol)) return u.protocol;
    return redact(u.origin + u.pathname);
  } catch {
    return "(unknown)";
  }
}

export interface NetworkEntry {
  url: string;
  method: string;
  status: number;
  durationMs: number;
  start: number;
}

export function networkEntry(req: Request, status: number): NetworkEntry {
  const t = req.timing();
  const start = t.startTime > 0 ? t.startTime : Date.now();
  const durationMs = Math.max(0, Math.round(t.responseStart >= 0 ? t.responseStart : Date.now() - start));
  return { url: publicUrl(req.url()), method: req.method(), status, durationMs, start };
}

export function writeHar(folder: string, entries: NetworkEntry[]): void {
  const dir = path.join(folder, "har");
  fs.mkdirSync(dir, { recursive: true });
  const sizes = { headersSize: -1, bodySize: -1, cookies: [], headers: [], httpVersion: "" };
  const log = {
    version: "1.2",
    creator: { name: "Gremlin", version: "0.1.0" },
    entries: entries.map(({ start, url, method, durationMs, status }) => ({
      startedDateTime: new Date(start).toISOString(), time: durationMs,
      request: { ...sizes, method, url, queryString: [] },
      response: { ...sizes, status, statusText: "", content: { size: 0, mimeType: "" }, redirectURL: "" },
      cache: {}, timings: { send: 0, wait: durationMs, receive: 0 },
    })),
  };
  fs.writeFileSync(path.join(dir, "network.har"), JSON.stringify({ log }));
}

/** Temporal offsets refer to the actual browser recording. Discard it on sensitive pages. */
export class Recording {
  private start = 0;
  private source?: string;
  private offsets = new Map<string, number>();
  sensitive = false;

  watch(page: Page): void {
    this.start = Date.now();
    page.on("framenavigated", (frame) => this.check(frame.url()));
    page.on("request", (req) => this.check(req.url()));
    page.on("console", (msg) => this.check(msg.text()));
    page.on("pageerror", (error) => this.check(error.message));
  }

  check(text: string): void {
    if (/fw_[A-Za-z0-9]+/.test(text)) this.sensitive = true;
  }

  async screenshot(page: Page, cdp: CDPSession, file: string, stepId: string): Promise<void> {
    if (!this.offsets.has(stepId)) this.offsets.set(stepId, (Date.now() - this.start) / 1000);
    const { password, secret } = await page.evaluate(() => ({
      password: Boolean(document.querySelector('input[type="password"]')),
      secret: /fw_[A-Za-z0-9]+/.test(document.body?.innerText ?? "") ||
        Array.from(document.querySelectorAll("input,textarea")).some((e) => /fw_[A-Za-z0-9]+/.test((e as HTMLInputElement).value))
    }));
    if (password || secret) this.sensitive = true;
    const vp = page.viewportSize();
    if (vp && vp.width > 1280 && !password && !secret) {
      const { data } = await cdp.send("Page.captureScreenshot", {
        format: "png", clip: { x: 0, y: 0, ...vp, scale: 1280 / vp.width },
      });
      fs.writeFileSync(file, Buffer.from(data, "base64"));
      return;
    }
    await page.screenshot({
      path: file,
      mask: [
        page.locator('input[type="password"]'),
        page.getByText(/fw_[A-Za-z0-9]+/),
        ...(secret ? [page.locator("body")] : []),
      ],
    });
  }

  async finish(page: Page): Promise<void> {
    const video = page.video();
    if (!video) return;
    if (this.sensitive) await video.delete();
    else this.source = await video.path();
  }

  async clip(stepId: string, outFile: string): Promise<boolean> {
    const offset = this.offsets.get(stepId);
    if (!this.source || this.sensitive || offset === undefined) return false;
    fs.mkdirSync(path.dirname(outFile), { recursive: true });
    const args = [
      "-n", "-ss", String(Math.max(0, offset - 1)), "-i", this.source,
      "-t", "4", "-an", "-c:v", "libvpx", "-deadline", "realtime", "-cpu-used", "8", outFile,
    ];
    return new Promise((resolve) => {
      const child = spawn("ffmpeg", args, { windowsHide: true, stdio: "ignore", timeout: 5000 });
      child.on("error", () => resolve(false));
      child.on("close", (code) => {
        const complete = code === 0 && (fs.statSync(outFile, { throwIfNoEntry: false })?.size ?? 0) > 0;
        resolve(complete);
      });
    });
  }
}
