import { deflateSync } from "node:zlib";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const ASSETS_DIR = join(HERE, "..", "assets");

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, "ascii");
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function encodeRgbaPng(width, height, pixels) {
  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y += 1) {
    raw[y * (stride + 1)] = 0;
    pixels.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;
  const idat = deflateSync(raw, { level: 9 });
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", idat),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

function setPixel(pixels, width, x, y, r, g, b, a = 255) {
  if (x < 0 || y < 0 || x >= width) return;
  const idx = (y * width + x) * 4;
  if (idx + 3 >= pixels.length) return;
  const alpha = a / 255;
  const inv = 1 - alpha;
  pixels[idx] = Math.round(r * alpha + pixels[idx] * inv);
  pixels[idx + 1] = Math.round(g * alpha + pixels[idx + 1] * inv);
  pixels[idx + 2] = Math.round(b * alpha + pixels[idx + 2] * inv);
  pixels[idx + 3] = Math.min(255, Math.round(a + pixels[idx + 3] * inv));
}

function roundedRectContains(x, y, size, margin, radius) {
  const min = margin;
  const max = size - margin;
  if (x < min || x >= max || y < min || y >= max) return false;
  const cx = x < min + radius ? min + radius : x > max - radius ? max - radius : x;
  const cy = y < min + radius ? min + radius : y > max - radius ? max - radius : y;
  return Math.hypot(x - cx, y - cy) <= radius;
}

function generateAppIcon(size) {
  const pixels = Buffer.alloc(size * size * 4);
  const cx = size / 2;
  const cy = size / 2;
  const outerR = size * 0.25;
  const ringThick = size * 0.065;
  const pupilR = size * 0.1;

  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      if (!roundedRectContains(x, y, size, size * 0.08, size * 0.19)) continue;
      // 主蓝渐变背景 (#2550AA -> #1D3F8A)
      const t = y / size;
      const bgR = Math.round(37 - t * 8);
      const bgG = Math.round(80 - t * 14);
      const bgB = Math.round(170 - t * 24);
      setPixel(pixels, size, x, y, bgR, bgG, bgB, 255);

      const d = Math.hypot(x - cx, y - cy);
      // 浅蓝观察环
      if (Math.abs(d - outerR) <= ringThick / 2) {
        setPixel(pixels, size, x, y, 238, 245, 255, 245);
      }
      // 核心焦点圆点
      if (d <= pupilR) {
        setPixel(pixels, size, x, y, 255, 255, 255, 255);
      }
    }
  }
  return encodeRgbaPng(size, size, pixels);
}

function generateTrayIcon(size, { alert = false, white = false } = {}) {
  const pixels = Buffer.alloc(size * size * 4);
  const cx = size / 2;
  const cy = size / 2;
  const outerR = size * 0.34;
  const ringThick = Math.max(1.5, size * 0.14);
  const pupilR = size * 0.14;
  // 模板图标用纯黑（macOS 由系统自动反色）；深色任务栏的 Windows/Linux 另用纯白版本。
  const base = white ? 255 : 0;

  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const d = Math.hypot(x + 0.5 - cx, y + 0.5 - cy);
      if (Math.abs(d - outerR) <= ringThick / 2 || d <= pupilR) {
        setPixel(pixels, size, x, y, base, base, base, 255);
      }
    }
  }

  if (alert) {
    const dotR = size * 0.19;
    const dotCx = size * 0.78;
    const dotCy = size * 0.78;
    for (let y = 0; y < size; y += 1) {
      for (let x = 0; x < size; x += 1) {
        const d = Math.hypot(x + 0.5 - dotCx, y + 0.5 - dotCy);
        if (d <= dotR) {
          setPixel(pixels, size, x, y, 180, 35, 24, 255);
        }
      }
    }
  }
  return encodeRgbaPng(size, size, pixels);
}

export function ensureIcons() {
  mkdirSync(ASSETS_DIR, { recursive: true });
  writeFileSync(join(ASSETS_DIR, "icon.png"), generateAppIcon(512));
  writeFileSync(join(ASSETS_DIR, "trayTemplate.png"), generateTrayIcon(16));
  writeFileSync(join(ASSETS_DIR, "trayTemplate@2x.png"), generateTrayIcon(32));
  writeFileSync(join(ASSETS_DIR, "trayAlert.png"), generateTrayIcon(16, { alert: true }));
  writeFileSync(join(ASSETS_DIR, "trayAlert@2x.png"), generateTrayIcon(32, { alert: true }));
  writeFileSync(join(ASSETS_DIR, "trayTemplateWhite.png"), generateTrayIcon(16, { white: true }));
  writeFileSync(join(ASSETS_DIR, "trayTemplateWhite@2x.png"), generateTrayIcon(32, { white: true }));
  writeFileSync(join(ASSETS_DIR, "trayAlertWhite.png"), generateTrayIcon(16, { alert: true, white: true }));
  writeFileSync(join(ASSETS_DIR, "trayAlertWhite@2x.png"), generateTrayIcon(32, { alert: true, white: true }));
}

ensureIcons();
console.log("[desktop] 图标已生成到 " + ASSETS_DIR);
