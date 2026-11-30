/**
 * Deterministic Prophecy Tablet renderer (tablet-v1).
 * Same prophecy text always produces the same PNG bytes.
 * Load the slab texture with setTabletSlabPng() before rendering.
 */
import fontData from './assets/tablet/montserrat-bold.json' with { type: 'json' };
import { decodePng, encodePng, type DecodedPng } from './pngCodec.js';
import { measureText, rasterizeGlyph, walkGlyphs, type Coverage, type FontFile } from './glyphRaster.js';

export const TABLET_TEMPLATE = {
  version: 'tablet-v1',
  width: 2160,
  height: 1000,
  /** Even black margin around the slab, in pixels. */
  margin: 40,
  minFontSize: 32,
  maxFontSize: 110,
  /** Line box height as a multiple of font size. Matches tablet #1 (63px at 40px type). */
  lineHeight: 1.575,
  /** Inset from the inner stone panel so type never touches the white border. */
  textPad: 36,
  fill: [242, 242, 245] as const,
  shadow: { dx: 0, dy: 2, color: [14, 26, 44] as const, alpha: 0.5 },
} as const;

/** Slab texture measurements, in pixels of src/assets/tablet/slab.png (derived from tablet #1). */
const SLAB = {
  width: 1022,
  height: 453,
  /** Inner stone panel, inside the white inlay, in texture pixels. */
  inner: { x: 45, y: 43, w: 931, h: 366 },
} as const;

const FONT = fontData as unknown as FontFile;

let slab: DecodedPng | null = null;
let background: Uint8Array | null = null;
const glyphCache = new Map<string, Coverage | null>();

/** Decode and cache the slab PNG. Call once before rendering (Node or browser). */
export function setTabletSlabPng(bytes: Uint8Array): void {
  slab = decodePng(bytes);
  if (slab.width !== SLAB.width || slab.height !== SLAB.height) {
    throw new Error(`Tablet slab texture must be ${SLAB.width}×${SLAB.height}.`);
  }
  const t = TABLET_TEMPLATE;
  background = new Uint8Array(t.width * t.height * 3);
  blitSlab(background, t.width, t.height, {
    x: t.margin,
    y: t.margin,
    w: t.width - t.margin * 2,
    h: t.height - t.margin * 2,
  });
}

export function tabletSlabReady(): boolean {
  return !!slab;
}

export function clearTabletGlyphCache() {
  glyphCache.clear();
}

function glyphAt(ch: string, fontSize: number): Coverage | null {
  const key = fontSize + ':' + ch;
  let g = glyphCache.get(key);
  if (g === undefined) {
    g = rasterizeGlyph(FONT, ch, fontSize);
    glyphCache.set(key, g);
  }
  return g;
}

/** Uppercase, keep manual line breaks, trim overall and per-line edges. */
export function normalizeProphecy(text: string): string {
  return text.replace(/\r\n/g, '\n').replace(/\r/g, '\n').trim().toUpperCase();
}

export function wrapProphecy(text: string, fontSize: number, maxWidth: number): string[] {
  const normalized = normalizeProphecy(text);
  if (!normalized) return [];
  const out: string[] = [];
  for (const para of normalized.split('\n')) {
    const words = para === '' ? [''] : para.split(/\s+/);
    let line = '';
    for (const word of words) {
      const trial = line ? line + ' ' + word : word;
      if (line && measureText(FONT, trial, fontSize) > maxWidth) {
        out.push(line);
        line = word;
      } else {
        line = trial;
      }
    }
    out.push(line);
  }
  return out;
}

function lineStep(fontSize: number): number {
  return fontSize * TABLET_TEMPLATE.lineHeight;
}

function fits(lines: string[], fontSize: number, boxW: number, boxH: number): boolean {
  if (lines.length * lineStep(fontSize) > boxH + 0.01) return false;
  for (const line of lines) {
    if (measureText(FONT, line, fontSize) > boxW + 0.01) return false;
  }
  return true;
}

export type TabletLayout = {
  fontSize: number;
  lines: string[];
  textBox: { x: number; y: number; w: number; h: number };
  slabRect: { x: number; y: number; w: number; h: number };
};

export function layoutProphecy(text: string): TabletLayout {
  const t = TABLET_TEMPLATE;
  const slabRect = { x: t.margin, y: t.margin, w: t.width - t.margin * 2, h: t.height - t.margin * 2 };
  const sx = slabRect.w / SLAB.width;
  const sy = slabRect.h / SLAB.height;
  const textBox = {
    x: Math.round(slabRect.x + (SLAB.inner.x + t.textPad / sx) * sx),
    y: Math.round(slabRect.y + (SLAB.inner.y + t.textPad / sy) * sy),
    w: Math.round((SLAB.inner.w - (2 * t.textPad) / sx) * sx),
    h: Math.round((SLAB.inner.h - (2 * t.textPad) / sy) * sy),
  };
  const normalized = normalizeProphecy(text);
  if (!normalized) return { fontSize: t.minFontSize, lines: [], textBox, slabRect };
  // Prefer keeping Cap's Enter line-breaks intact by shrinking the type first.
  // If a line still cannot fit at the minimum size, fall back to word wrap.
  const manual = normalized.split('\n');
  let lo: number = t.minFontSize;
  let hi: number = t.maxFontSize;
  let best = 0;
  let bestLines: string[] = manual;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (fits(manual, mid, textBox.w, textBox.h)) {
      best = mid;
      bestLines = manual;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  if (!best) {
    lo = t.minFontSize;
    hi = t.maxFontSize;
    best = t.minFontSize;
    bestLines = wrapProphecy(normalized, best, textBox.w);
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const lines = wrapProphecy(normalized, mid, textBox.w);
      if (fits(lines, mid, textBox.w, textBox.h)) {
        best = mid;
        bestLines = lines;
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }
  }
  return { fontSize: best, lines: bestLines, textBox, slabRect };
}

function blitSlab(dest: Uint8Array, width: number, height: number, rect: { x: number; y: number; w: number; h: number }) {
  if (!slab) throw new Error('Tablet slab texture is not loaded.');
  const sw = slab.width;
  const sh = slab.height;
  const src = slab.rgba;
  for (let y = 0; y < rect.h; y++) {
    const dy = rect.y + y;
    if (dy < 0 || dy >= height) continue;
    const v = (y + 0.5) * sh / rect.h - 0.5;
    const y0 = v < 0 ? 0 : v >= sh - 1 ? sh - 1 : Math.floor(v);
    const y1 = y0 + 1 < sh ? y0 + 1 : y0;
    const fy = v < 0 ? 0 : v >= sh - 1 ? 0 : v - y0;
    for (let x = 0; x < rect.w; x++) {
      const dx = rect.x + x;
      if (dx < 0 || dx >= width) continue;
      const u = (x + 0.5) * sw / rect.w - 0.5;
      const x0 = u < 0 ? 0 : u >= sw - 1 ? sw - 1 : Math.floor(u);
      const x1 = x0 + 1 < sw ? x0 + 1 : x0;
      const fx = u < 0 ? 0 : u >= sw - 1 ? 0 : u - x0;
      const i00 = (y0 * sw + x0) * 4;
      const i10 = (y0 * sw + x1) * 4;
      const i01 = (y1 * sw + x0) * 4;
      const i11 = (y1 * sw + x1) * 4;
      const r = lerp2(src[i00], src[i10], src[i01], src[i11], fx, fy);
      const g = lerp2(src[i00 + 1], src[i10 + 1], src[i01 + 1], src[i11 + 1], fx, fy);
      const b = lerp2(src[i00 + 2], src[i10 + 2], src[i01 + 2], src[i11 + 2], fx, fy);
      const a = lerp2(src[i00 + 3], src[i10 + 3], src[i01 + 3], src[i11 + 3], fx, fy) / 255;
      const di = (dy * width + dx) * 3;
      dest[di] = Math.round(r * a);
      dest[di + 1] = Math.round(g * a);
      dest[di + 2] = Math.round(b * a);
    }
  }
}

function lerp2(c00: number, c10: number, c01: number, c11: number, fx: number, fy: number): number {
  const a = c00 + (c10 - c00) * fx;
  const b = c01 + (c11 - c01) * fx;
  return a + (b - a) * fy;
}

function blitCoverage(
  dest: Uint8Array, width: number, height: number,
  cov: Coverage, px: number, py: number,
  color: readonly [number, number, number], alpha: number,
  clip: { x: number; y: number; w: number; h: number },
) {
  const x0 = Math.round(px + cov.originX);
  const y0 = Math.round(py + cov.originY);
  const clipX1 = clip.x + clip.w;
  const clipY1 = clip.y + clip.h;
  for (let y = 0; y < cov.h; y++) {
    const dy = y0 + y;
    if (dy < clip.y || dy >= clipY1 || dy < 0 || dy >= height) continue;
    for (let x = 0; x < cov.w; x++) {
      const c = cov.data[y * cov.w + x];
      if (!c) continue;
      const dx = x0 + x;
      if (dx < clip.x || dx >= clipX1 || dx < 0 || dx >= width) continue;
      const a = (c / 255) * alpha;
      if (a <= 0) continue;
      const di = (dy * width + dx) * 3;
      dest[di] = Math.round(dest[di] * (1 - a) + color[0] * a);
      dest[di + 1] = Math.round(dest[di + 1] * (1 - a) + color[1] * a);
      dest[di + 2] = Math.round(dest[di + 2] * (1 - a) + color[2] * a);
    }
  }
}

function drawText(dest: Uint8Array, width: number, height: number, layout: TabletLayout) {
  const { fontSize, lines, textBox } = layout;
  if (!lines.length) return;
  const t = TABLET_TEMPLATE;
  const step = lineStep(fontSize);
  const blockH = lines.length * step;
  const cap = (FONT.capHeight / FONT.unitsPerEm) * fontSize;
  const blockTop = textBox.y + (textBox.h - blockH) / 2;
  const clip = {
    x: textBox.x - 4,
    y: textBox.y - 4,
    w: textBox.w + 8,
    h: textBox.h + 8,
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line) continue;
    const lw = measureText(FONT, line, fontSize);
    const penX = textBox.x + (textBox.w - lw) / 2;
    const capTop = blockTop + i * step + (step - cap) / 2;
    const baseline = capTop + cap;
    walkGlyphs(FONT, line, fontSize, (ch, x) => {
      const cov = glyphAt(ch, fontSize);
      if (!cov) return;
      blitCoverage(dest, width, height, cov, penX + x + t.shadow.dx, baseline + t.shadow.dy, t.shadow.color, t.shadow.alpha, clip);
      blitCoverage(dest, width, height, cov, penX + x, baseline, t.fill, 1, clip);
    });
  }
}

/** Render the tablet to an RGB buffer (3 bytes per pixel). */
export function renderTabletRgb(text: string): Uint8Array {
  if (!slab || !background) throw new Error('Tablet slab texture is not loaded.');
  const t = TABLET_TEMPLATE;
  const dest = new Uint8Array(background); // copy the pre-scaled slab on black
  const layout = layoutProphecy(text);
  drawText(dest, t.width, t.height, layout);
  return dest;
}

/** Render a deterministic tablet-v1 PNG. */
export function renderTabletPng(text: string): Uint8Array {
  const rgb = renderTabletRgb(text);
  return encodePng(TABLET_TEMPLATE.width, TABLET_TEMPLATE.height, rgb, 3);
}

