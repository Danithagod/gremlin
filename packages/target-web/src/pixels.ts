/**
 * Reading colours off screenshots. Chrome's PNGs are 8-bit RGB or RGBA and not interlaced, so a
 * small decoder (zlib plus the five row filters) is enough; no image library is needed.
 */
import { inflateSync } from "node:zlib";

export interface Pixels {
  width: number;
  height: number;
  /** RGB triples, row by row */
  rgb: Uint8Array;
}

export function decodePng(png: Buffer): Pixels {
  if (png.readUInt32BE(0) !== 0x89504e47) throw new Error("not a PNG");
  let pos = 8;
  let width = 0;
  let height = 0;
  let channels = 0;
  const data: Buffer[] = [];
  while (pos < png.length) {
    const len = png.readUInt32BE(pos);
    const type = png.toString("latin1", pos + 4, pos + 8);
    const body = png.subarray(pos + 8, pos + 8 + len);
    if (type === "IHDR") {
      width = body.readUInt32BE(0);
      height = body.readUInt32BE(4);
      const depth = body[8];
      const colour = body[9];
      if (depth !== 8 || body[12] !== 0 || (colour !== 2 && colour !== 6)) throw new Error("unsupported PNG");
      channels = colour === 6 ? 4 : 3;
    } else if (type === "IDAT") data.push(body);
    else if (type === "IEND") break;
    pos += 12 + len;
  }
  const raw = inflateSync(Buffer.concat(data));
  const stride = width * channels;
  const out = new Uint8Array(width * height * 3);
  let prev = new Uint8Array(stride);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)]!;
    const line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    const cur = new Uint8Array(stride);
    for (let i = 0; i < stride; i++) {
      const a = i >= channels ? cur[i - channels]! : 0;
      const b = prev[i]!;
      const c = i >= channels ? prev[i - channels]! : 0;
      let v = line[i]!;
      if (filter === 1) v += a;
      else if (filter === 2) v += b;
      else if (filter === 3) v += (a + b) >> 1;
      else if (filter === 4) {
        const p = a + b - c;
        const pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
        v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      cur[i] = v & 255;
    }
    for (let x = 0; x < width; x++) {
      out.set(cur.subarray(x * channels, x * channels + 3), (y * width + x) * 3);
    }
    prev = cur;
  }
  return { width, height, rgb: out };
}

const hex = (r: number, g: number, b: number) => "#" + [r, g, b].map((v) => v.toString(16).padStart(2, "0")).join("");

function luminance(r: number, g: number, b: number): number {
  const [lr, lg, lb] = [r, g, b].map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * lr! + 0.7152 * lg! + 0.0722 * lb!;
}

export function contrastOf(a: [number, number, number], b: [number, number, number]): number {
  const [l1, l2] = [luminance(...a), luminance(...b)].sort((x, y) => y - x);
  return (l1! + 0.05) / (l2! + 0.05);
}

export interface InkReading {
  fg: string;
  bg: string;
  ratio: number;
}

/**
 * Text and background colours from two shots of the same box: with the text drawn, and with
 * the text made transparent. Pixels that differ are the glyphs; the same pixel in the second
 * shot is what lies behind them, so a fill drawn by another layer, a gradient or a picture is
 * measured where the text actually sits. The reading is the median over the glyph cores (the
 * tenth of drawn pixels furthest from what is behind them, past the anti-aliased edges). Null
 * when too little text was drawn to read.
 */
export function readInk(withText: Pixels, withoutText: Pixels): InkReading | null {
  if (withText.width !== withoutText.width || withText.height !== withoutText.height) return null;
  const n = withText.width * withText.height;
  const drawn: [number, number][] = [];
  for (let p = 0; p < n; p++) {
    const i = p * 3;
    const d = Math.abs(withText.rgb[i]! - withoutText.rgb[i]!) + Math.abs(withText.rgb[i + 1]! - withoutText.rgb[i + 1]!) + Math.abs(withText.rgb[i + 2]! - withoutText.rgb[i + 2]!);
    if (d >= 24) drawn.push([d, i]);
  }
  if (drawn.length < 8) return null;
  drawn.sort((a, b) => b[0] - a[0]);
  const cores = drawn.slice(0, Math.max(4, Math.ceil(drawn.length * 0.1)));
  const readings = cores
    .map(([, i]) => {
      const ink: [number, number, number] = [withText.rgb[i]!, withText.rgb[i + 1]!, withText.rgb[i + 2]!];
      const back: [number, number, number] = [withoutText.rgb[i]!, withoutText.rgb[i + 1]!, withoutText.rgb[i + 2]!];
      return { ink, back, ratio: contrastOf(ink, back) };
    })
    .sort((a, b) => a.ratio - b.ratio);
  const mid = readings[Math.floor(readings.length / 2)]!;
  return { fg: hex(...mid.ink), bg: hex(...mid.back), ratio: mid.ratio };
}
