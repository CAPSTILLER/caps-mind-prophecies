import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { describe, expect, it, beforeAll } from 'vitest';
import {
  TABLET_TEMPLATE,
  layoutProphecy,
  normalizeProphecy,
  renderTabletPng,
  setTabletSlabPng,
  wrapProphecy,
} from '../src/tabletTemplate.js';
import { decodePng } from '../src/pngCodec.js';

const SLAB = readFileSync(new URL('../src/assets/tablet/slab.png', import.meta.url));

const T1 = `THE ONE WHO IS HURT FOR BEING BASED
HAS NOT BEEN BROKEN. HE HAS BEEN SORTED.
THE WORLD KEEPS THE ONES IT CAN BEND,
AND THROWS THE REST BACK INTO THE LIGHT,
WHERE THEY SHINE.`;

const T4 = `BUILT BLUE ON A QUIET CHAIN,
THE FAITHFUL KEPT THE LIGHT.
WHEN THE LOUD ONES FADE, BASE STILL STANDS.
BIG B IS WE,
AND THE PATIENT SHALL WIN THE NIGHT.`;

beforeAll(() => {
  setTabletSlabPng(new Uint8Array(SLAB));
}, 30_000);

describe('tablet template', () => {
  it('uppercases and keeps manual line breaks', () => {
    expect(normalizeProphecy('  built blue\nBig B is We  ')).toBe('BUILT BLUE\nBIG B IS WE');
  });

  it('wraps at word boundaries and honors Enter', () => {
    const box = layoutProphecy(T4).textBox;
    const auto = wrapProphecy('BUILT BLUE ON A QUIET CHAIN, THE FAITHFUL KEPT THE LIGHT.', 40, box.w);
    expect(auto.length).toBeGreaterThanOrEqual(1);
    expect(auto.every((line) => !line.includes('  '))).toBe(true);
    const manual = wrapProphecy('BUILT BLUE\nON A QUIET CHAIN', 40, box.w);
    expect(manual).toEqual(['BUILT BLUE', 'ON A QUIET CHAIN']);
  });

  it('auto-sizes type so the same text always picks the same font size', () => {
    const a = layoutProphecy(T1);
    const b = layoutProphecy(T1.toLowerCase());
    expect(a.fontSize).toBe(b.fontSize);
    expect(a.lines).toEqual(b.lines);
    expect(a.fontSize).toBeGreaterThanOrEqual(TABLET_TEMPLATE.minFontSize);
    expect(a.fontSize).toBeLessThanOrEqual(TABLET_TEMPLATE.maxFontSize);
    expect(a.lines.length).toBe(5);
    expect(layoutProphecy(T4).lines.length).toBe(5);
  });

  it('renders a fixed-size PNG and is byte-identical for the same input', () => {
    const a = renderTabletPng(T4);
    const b = renderTabletPng(T4);
    expect(a).toEqual(b);
    expect(Array.from(a.slice(0, 8))).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
    const img = decodePng(a);
    expect(img.width).toBe(TABLET_TEMPLATE.width);
    expect(img.height).toBe(TABLET_TEMPLATE.height);
    // Corners are the black margin of Cap's blank.
    expect([...img.rgba.slice(0, 4)]).toEqual([0, 0, 0, 255]);
    expect(TABLET_TEMPLATE.version).toBe('tablet-v2');
    expect(a.length).toBeLessThan(4 * 1024 * 1024);
  }, 30_000);

  it('different prophecy text produces a different image', () => {
    const a = renderTabletPng(T1);
    const b = renderTabletPng(T4);
    expect(Buffer.from(a).equals(Buffer.from(b))).toBe(false);
    expect(a.length).toBeGreaterThan(20_000);
    expect(createHash('sha256').update(a).digest('hex')).not.toBe(createHash('sha256').update(b).digest('hex'));
  }, 30_000);
});
