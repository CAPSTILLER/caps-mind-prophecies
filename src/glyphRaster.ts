/**
 * Deterministic glyph rasterizer: flatten font outlines, nonzero-winding fill,
 * 4× supersampling. Same font size and path always produce the same coverage.
 */

export type PathCmd = [string, ...number[]];

export type Glyph = { adv: number; cmds: PathCmd[] };

export type FontFile = {
  fontName: string;
  unitsPerEm: number;
  capHeight: number;
  ascender: number;
  descender: number;
  glyphs: Record<string, Glyph>;
  kern: Record<string, number>;
};

export type Coverage = { w: number; h: number; originX: number; originY: number; data: Uint8Array };

const SSAA = 4;

function flattenCmds(cmds: PathCmd[], flatness: number): number[][] {
  const contours: number[][] = [];
  let cur: number[] | null = null;
  let cx = 0;
  let cy = 0;
  let sx = 0;
  let sy = 0;
  const move = (x: number, y: number) => {
    cur = [x, y];
    contours.push(cur);
    cx = sx = x;
    cy = sy = y;
  };
  const line = (x: number, y: number) => {
    if (!cur) move(cx, cy);
    cur!.push(x, y);
    cx = x;
    cy = y;
  };
  for (const cmd of cmds) {
    const op = cmd[0];
    if (op === 'M') move(cmd[1], cmd[2]);
    else if (op === 'L') line(cmd[1], cmd[2]);
    else if (op === 'Q') {
      flattenQuad(cx, cy, cmd[1], cmd[2], cmd[3], cmd[4], flatness, line);
    } else if (op === 'C') {
      flattenCubic(cx, cy, cmd[1], cmd[2], cmd[3], cmd[4], cmd[5], cmd[6], flatness, line);
    } else if (op === 'Z') {
      if (cur && (cx !== sx || cy !== sy)) line(sx, sy);
      cx = sx;
      cy = sy;
      cur = null;
    }
  }
  return contours;
}

function flattenQuad(
  x0: number, y0: number, x1: number, y1: number, x2: number, y2: number,
  flatness: number, line: (x: number, y: number) => void,
) {
  // Deviation of the control point from the chord.
  const dx = x0 + x2 - 2 * x1;
  const dy = y0 + y2 - 2 * y1;
  if (dx * dx + dy * dy <= flatness * flatness * 4) {
    line(x2, y2);
    return;
  }
  const ax = (x0 + x1) / 2, ay = (y0 + y1) / 2;
  const bx = (x1 + x2) / 2, by = (y1 + y2) / 2;
  const mx = (ax + bx) / 2, my = (ay + by) / 2;
  flattenQuad(x0, y0, ax, ay, mx, my, flatness, line);
  flattenQuad(mx, my, bx, by, x2, y2, flatness, line);
}

function flattenCubic(
  x0: number, y0: number, x1: number, y1: number, x2: number, y2: number, x3: number, y3: number,
  flatness: number, line: (x: number, y: number) => void,
) {
  const dx = Math.abs(x0 + x2 - x1 - x1) + Math.abs(x1 + x3 - x2 - x2);
  const dy = Math.abs(y0 + y2 - y1 - y1) + Math.abs(y1 + y3 - y2 - y2);
  if (dx + dy <= flatness) {
    line(x3, y3);
    return;
  }
  const ax = (x0 + x1) / 2, ay = (y0 + y1) / 2;
  const bx = (x1 + x2) / 2, by = (y1 + y2) / 2;
  const cx = (x2 + x3) / 2, cy = (y2 + y3) / 2;
  const dx1 = (ax + bx) / 2, dy1 = (ay + by) / 2;
  const dx2 = (bx + cx) / 2, dy2 = (by + cy) / 2;
  const mx = (dx1 + dx2) / 2, my = (dy1 + dy2) / 2;
  flattenCubic(x0, y0, ax, ay, dx1, dy1, mx, my, flatness, line);
  flattenCubic(mx, my, dx2, dy2, cx, cy, x3, y3, flatness, line);
}

function pathBBox(contours: number[][]): { minX: number; minY: number; maxX: number; maxY: number } {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const c of contours) {
    for (let i = 0; i < c.length; i += 2) {
      if (c[i] < minX) minX = c[i];
      if (c[i] > maxX) maxX = c[i];
      if (c[i + 1] < minY) minY = c[i + 1];
      if (c[i + 1] > maxY) maxY = c[i + 1];
    }
  }
  if (!Number.isFinite(minX)) return { minX: 0, minY: 0, maxX: 0, maxY: 0 };
  return { minX, minY, maxX, maxY };
}

/** Rasterize a glyph at a pixel font size. Origin is the baseline pen position, y down. */
export function rasterizeGlyph(font: FontFile, ch: string, fontSize: number): Coverage | null {
  const g = font.glyphs[ch];
  if (!g || !g.cmds.length) return null;
  const scale = fontSize / font.unitsPerEm;
  // Flatten in pixel space. y is flipped (font y-up -> image y-down) at fill time.
  const flatness = 0.2 / SSAA;
  const contours = flattenCmds(g.cmds, flatness / Math.max(scale, 1e-6));
  const bbox = pathBBox(contours);
  const pad = 1;
  const minX = Math.floor(bbox.minX * scale) - pad;
  const maxX = Math.ceil(bbox.maxX * scale) + pad;
  // font y-up: dest y = -fontY * scale
  const minY = Math.floor(-bbox.maxY * scale) - pad;
  const maxY = Math.ceil(-bbox.minY * scale) + pad;
  const w = Math.max(1, maxX - minX);
  const h = Math.max(1, maxY - minY);
  const sw = w * SSAA;
  const sh = h * SSAA;
  const cover = new Uint16Array(sw * sh);
  const s = scale * SSAA;
  const ox = -minX * SSAA;
  const oy = -minY * SSAA;
  fillNonZero(cover, sw, sh, contours, s, ox, oy);
  const data = new Uint8Array(w * h);
  const n = SSAA * SSAA;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let sum = 0;
      const by = y * SSAA;
      const bx = x * SSAA;
      for (let iy = 0; iy < SSAA; iy++) {
        const row = (by + iy) * sw + bx;
        for (let ix = 0; ix < SSAA; ix++) sum += cover[row + ix];
      }
      data[y * w + x] = Math.round((sum * 255) / n);
    }
  }
  return { w, h, originX: minX, originY: minY, data };
}

function fillNonZero(
  cover: Uint16Array, w: number, h: number, contours: number[][],
  scale: number, ox: number, oy: number,
) {
  // For each supersampled row, collect edge crossings.
  type Hit = { x: number; wind: number };
  const hits: Hit[] = [];
  for (let y = 0; y < h; y++) {
    const ly = y + 0.5;
    hits.length = 0;
    for (const c of contours) {
      const n = c.length / 2;
      if (n < 2) continue;
      for (let i = 0; i < n; i++) {
        const j = i + 1 < n ? i + 1 : 0;
        const y1 = oy - c[i * 2 + 1] * scale;
        const y2 = oy - c[j * 2 + 1] * scale;
        if (y1 === y2) continue;
        const dy = y2 - y1;
        // Include the top endpoint, exclude the bottom (standard).
        const ymin = y1 < y2 ? y1 : y2;
        const ymax = y1 < y2 ? y2 : y1;
        if (ly < ymin || ly >= ymax) continue;
        const x1 = ox + c[i * 2] * scale;
        const x2 = ox + c[j * 2] * scale;
        const t = (ly - y1) / dy;
        hits.push({ x: x1 + t * (x2 - x1), wind: dy > 0 ? 1 : -1 });
      }
    }
    if (!hits.length) continue;
    hits.sort((a, b) => a.x - b.x || a.wind - b.wind);
    let wind = 0;
    const row = y * w;
    for (let i = 0; i < hits.length; i++) {
      wind += hits[i].wind;
      if (wind !== 0) {
        const x0 = Math.max(0, Math.min(w, Math.round(hits[i].x)));
        const x1 = Math.max(0, Math.min(w, Math.round(i + 1 < hits.length ? hits[i + 1].x : w)));
        for (let x = x0; x < x1; x++) cover[row + x] = 1;
      }
    }
  }
}

export function measureText(font: FontFile, text: string, fontSize: number): number {
  const scale = fontSize / font.unitsPerEm;
  let x = 0;
  let prev = '';
  for (const ch of text) {
    if (prev) {
      const k = font.kern[prev + ch];
      if (k) x += k * scale;
    }
    const g = font.glyphs[ch] || font.glyphs['?'];
    x += (g ? g.adv : font.unitsPerEm) * scale;
    prev = ch;
  }
  return x;
}

export function walkGlyphs(
  font: FontFile, text: string, fontSize: number,
  fn: (ch: string, x: number) => void,
) {
  const scale = fontSize / font.unitsPerEm;
  let x = 0;
  let prev = '';
  for (const ch of text) {
    if (prev) {
      const k = font.kern[prev + ch];
      if (k) x += k * scale;
    }
    fn(ch, x);
    const g = font.glyphs[ch] || font.glyphs['?'];
    x += (g ? g.adv : font.unitsPerEm) * scale;
    prev = ch;
  }
}
