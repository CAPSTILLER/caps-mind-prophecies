/**
 * Deterministic PNG encode/decode (8-bit RGB or RGBA, no interlace).
 * Encode always writes 8-bit RGB, filter 0, zlib level 6, no ancillary chunks,
 * so the same pixels always produce the same bytes.
 */
import { zlibSync, unzlibSync } from 'fflate';

const SIG = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c;
  }
  return t;
})();

function crc32(buf: Uint8Array, start = 0, end = buf.length): number {
  let c = 0xffffffff;
  for (let i = start; i < end; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function u32(n: number): Uint8Array {
  return new Uint8Array([(n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff]);
}

function readU32(b: Uint8Array, i: number): number {
  return ((b[i] << 24) | (b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3]) >>> 0;
}

function concat(parts: Uint8Array[]): Uint8Array {
  let n = 0;
  for (const p of parts) n += p.length;
  const out = new Uint8Array(n);
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

function chunk(type: string, data: Uint8Array): Uint8Array {
  const t = new TextEncoder().encode(type);
  const body = concat([t, data]);
  const crc = u32(crc32(body));
  return concat([u32(data.length), body, crc]);
}

/** Encode an opaque RGB or RGBA buffer as a deterministic PNG. */
export function encodePng(width: number, height: number, pixels: Uint8Array, channels: 3 | 4 = 4): Uint8Array {
  if (pixels.length !== width * height * channels) {
    throw new Error('PNG pixel buffer size does not match width and height.');
  }
  const row = 1 + width * 3;
  const raw = new Uint8Array(row * height);
  for (let y = 0; y < height; y++) {
    const o = y * row;
    raw[o] = 0; // filter None
    if (channels === 3) {
      raw.set(pixels.subarray(y * width * 3, (y + 1) * width * 3), o + 1);
    } else {
      let d = o + 1;
      let s = y * width * 4;
      for (let x = 0; x < width; x++) {
        raw[d] = pixels[s];
        raw[d + 1] = pixels[s + 1];
        raw[d + 2] = pixels[s + 2];
        d += 3;
        s += 4;
      }
    }
  }
  const compressed = zlibSync(raw, { level: 6 });
  const ihdr = new Uint8Array(13);
  ihdr.set(u32(width), 0);
  ihdr.set(u32(height), 4);
  ihdr[8] = 8;
  ihdr[9] = 2; // RGB
  return concat([SIG, chunk('IHDR', ihdr), chunk('IDAT', compressed), chunk('IEND', new Uint8Array(0))]);
}

export type DecodedPng = { width: number; height: number; rgba: Uint8Array };

/** Decode an 8-bit RGB or RGBA PNG into an RGBA buffer. */
export function decodePng(bytes: Uint8Array): DecodedPng {
  if (bytes.length < 8 || SIG.some((v, i) => bytes[i] !== v)) throw new Error('Not a PNG file.');
  let i = 8;
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  const idats: Uint8Array[] = [];
  while (i + 12 <= bytes.length) {
    const len = readU32(bytes, i);
    const type = String.fromCharCode(bytes[i + 4], bytes[i + 5], bytes[i + 6], bytes[i + 7]);
    const data = bytes.subarray(i + 8, i + 8 + len);
    const crc = readU32(bytes, i + 8 + len);
    if (crc32(bytes, i + 4, i + 8 + len) !== crc) throw new Error('PNG chunk checksum failed.');
    if (type === 'IHDR') {
      width = readU32(data, 0);
      height = readU32(data, 4);
      bitDepth = data[8];
      colorType = data[9];
      if (bitDepth !== 8 || (colorType !== 2 && colorType !== 6) || data[10] || data[11] || data[12]) {
        throw new Error('Unsupported PNG format. Need 8-bit RGB or RGBA, no interlace.');
      }
    } else if (type === 'IDAT') idats.push(data);
    else if (type === 'IEND') break;
    i += 12 + len;
  }
  if (!width || !height || !idats.length) throw new Error('PNG is missing image data.');
  const raw = unzlibSync(concat(idats));
  const ch = colorType === 6 ? 4 : 3;
  const stride = width * ch;
  const rgba = new Uint8Array(width * height * 4);
  const prev = new Uint8Array(stride);
  let o = 0;
  for (let y = 0; y < height; y++) {
    const filter = raw[o];
    const row = raw.subarray(o + 1, o + 1 + stride);
    o += 1 + stride;
    const cur = unfilter(filter, row, prev, ch);
    prev.set(cur);
    if (ch === 4) rgba.set(cur, y * width * 4);
    else {
      let d = y * width * 4;
      for (let x = 0; x < width; x++) {
        rgba[d] = cur[x * 3];
        rgba[d + 1] = cur[x * 3 + 1];
        rgba[d + 2] = cur[x * 3 + 2];
        rgba[d + 3] = 255;
        d += 4;
      }
    }
  }
  return { width, height, rgba };
}

function unfilter(filter: number, row: Uint8Array, prev: Uint8Array, bpp: number): Uint8Array {
  const out = new Uint8Array(row.length);
  if (filter === 0) {
    out.set(row);
    return out;
  }
  for (let i = 0; i < row.length; i++) {
    const left = i >= bpp ? out[i - bpp] : 0;
    const up = prev[i];
    const upLeft = i >= bpp ? prev[i - bpp] : 0;
    let v = row[i];
    if (filter === 1) v += left;
    else if (filter === 2) v += up;
    else if (filter === 3) v += (left + up) >> 1;
    else if (filter === 4) v += paeth(left, up, upLeft);
    else throw new Error('Unsupported PNG filter.');
    out[i] = v & 0xff;
  }
  return out;
}

function paeth(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
}
