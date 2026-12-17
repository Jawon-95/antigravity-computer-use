// Zero-dependency lightweight GIF89a encoder (3-3-2 / 6-6-6 adaptive palette + LZW compression)
// Used by gif_creator to encode recorded action frames directly inside the MV3 Service Worker.

function buildUniformPalette() {
  // 6x6x6 RGB web-safe cube (216 colors) + 40 grayscale/accent levels = 256 colors
  const pal = new Uint8Array(256 * 3);
  let idx = 0;
  for (let r = 0; r < 6; r++) {
    for (let g = 0; g < 6; g++) {
      for (let b = 0; b < 6; b++) {
        pal[idx * 3] = Math.round((r * 255) / 5);
        pal[idx * 3 + 1] = Math.round((g * 255) / 5);
        pal[idx * 3 + 2] = Math.round((b * 255) / 5);
        idx++;
      }
    }
  }
  // 38 grayscale steps + 2 terracotta accents for click indicators
  for (let i = 0; i < 38; i++) {
    const v = Math.round((i * 255) / 37);
    pal[idx * 3] = v;
    pal[idx * 3 + 1] = v;
    pal[idx * 3 + 2] = v;
    idx++;
  }
  // 254: Terracotta #C6613F, 255: Bright red #EF4444
  pal[254 * 3] = 198; pal[254 * 3 + 1] = 97; pal[254 * 3 + 2] = 63;
  pal[255 * 3] = 239; pal[255 * 3 + 1] = 68; pal[255 * 3 + 2] = 68;
  return pal;
}

const GLOBAL_PALETTE = buildUniformPalette();

function quantizeRgbaToIndices(rgba, width, height) {
  const count = width * height;
  const out = new Uint8Array(count);
  for (let i = 0; i < count; i++) {
    const p = i * 4;
    const r = rgba[p];
    const g = rgba[p + 1];
    const b = rgba[p + 2];
    const maxC = Math.max(r, g, b);
    const minC = Math.min(r, g, b);
    if (maxC - minC <= 8) {
      const grayIdx = Math.round((r * 37) / 255);
      out[i] = 216 + grayIdx;
    } else if (Math.abs(r - 198) < 18 && Math.abs(g - 97) < 18 && Math.abs(b - 63) < 18) {
      out[i] = 254;
    } else if (r > 220 && g < 85 && b < 85) {
      out[i] = 255;
    } else {
      const ri = Math.round((r * 5) / 255);
      const gi = Math.round((g * 5) / 255);
      const bi = Math.round((b * 5) / 255);
      out[i] = ri * 36 + gi * 6 + bi;
    }
  }
  return out;
}

function lzwEncode(indices, minCodeSize = 8) {
  const clearCode = 1 << minCodeSize;
  const eoiCode = clearCode + 1;
  const bytes = [];
  let bitBuf = 0;
  let bitCount = 0;

  const emitCode = (code, size) => {
    bitBuf |= code << bitCount;
    bitCount += size;
    while (bitCount >= 8) {
      bytes.push(bitBuf & 0xff);
      bitBuf >>= 8;
      bitCount -= 8;
    }
  };

  let codeSize = minCodeSize + 1;
  let nextCode = eoiCode + 1;
  // Flat hash table for fast prefix+symbol -> code lookup (max 4096 entries)
  const TABLE_SIZE = 8192;
  const keys = new Int32Array(TABLE_SIZE).fill(-1);
  const vals = new Int16Array(TABLE_SIZE);

  const resetTable = () => {
    keys.fill(-1);
    codeSize = minCodeSize + 1;
    nextCode = eoiCode + 1;
  };

  emitCode(clearCode, codeSize);
  let prefix = indices[0];

  for (let i = 1; i < indices.length; i++) {
    const sym = indices[i];
    const key = (prefix << 8) | sym;
    let slot = ((key * 2654435761) >>> 19) & (TABLE_SIZE - 1);
    let found = -1;
    while (keys[slot] !== -1) {
      if (keys[slot] === key) {
        found = vals[slot];
        break;
      }
      slot = (slot + 1) & (TABLE_SIZE - 1);
    }

    if (found !== -1) {
      prefix = found;
    } else {
      emitCode(prefix, codeSize);
      if (nextCode < 4096) {
        keys[slot] = key;
        vals[slot] = nextCode++;
        if (nextCode > (1 << codeSize) && codeSize < 12) {
          codeSize++;
        }
      } else {
        emitCode(clearCode, codeSize);
        resetTable();
      }
      prefix = sym;
    }
  }

  emitCode(prefix, codeSize);
  emitCode(eoiCode, codeSize);
  if (bitCount > 0) bytes.push(bitBuf & 0xff);

  // Pack into GIF sub-blocks (max 255 bytes each)
  const out = [minCodeSize];
  for (let i = 0; i < bytes.length; i += 255) {
    const len = Math.min(255, bytes.length - i);
    out.push(len);
    for (let j = 0; j < len; j++) out.push(bytes[i + j]);
  }
  out.push(0); // block terminator
  return out;
}

/**
 * Encode an array of { rgba: Uint8ClampedArray, delayCs?: number } into a valid GIF89a Uint8Array.
 */
export function encodeGif(frames, width, height) {
  const chunks = [];
  const pushBytes = (arr) => chunks.push(arr instanceof Uint8Array ? arr : new Uint8Array(arr));

  // Header GIF89a
  pushBytes([0x47, 0x49, 0x46, 0x38, 0x39, 0x61]);
  // Logical Screen Descriptor (Global Color Table flag = 1, 8-bit = 256 colors -> packed 0xF7)
  pushBytes([
    width & 0xff, (width >> 8) & 0xff,
    height & 0xff, (height >> 8) & 0xff,
    0xf7, 0x00, 0x00,
  ]);
  // Global Color Table (768 bytes)
  pushBytes(GLOBAL_PALETTE);
  // NETSCAPE2.0 Application Extension (infinite loop)
  pushBytes([
    0x21, 0xff, 0x0b,
    0x4e, 0x45, 0x54, 0x53, 0x43, 0x41, 0x50, 0x45, 0x32, 0x2e, 0x30,
    0x03, 0x01, 0x00, 0x00, 0x00,
  ]);

  for (const frame of frames) {
    const delayCs = Math.max(2, Math.min(600, Math.round(frame.delayCs || 60)));
    // Graphic Control Extension
    pushBytes([
      0x21, 0xf9, 0x04,
      0x04, // dispose = do not dispose
      delayCs & 0xff, (delayCs >> 8) & 0xff,
      0x00, 0x00,
    ]);
    // Image Descriptor
    pushBytes([
      0x2c,
      0x00, 0x00, 0x00, 0x00,
      width & 0xff, (width >> 8) & 0xff,
      height & 0xff, (height >> 8) & 0xff,
      0x00,
    ]);
    const indices = quantizeRgbaToIndices(frame.rgba, width, height);
    pushBytes(lzwEncode(indices, 8));
  }

  // Trailer
  pushBytes([0x3b]);

  let total = 0;
  for (const c of chunks) total += c.length;
  const result = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    result.set(c, offset);
    offset += c.length;
  }
  return result;
}
