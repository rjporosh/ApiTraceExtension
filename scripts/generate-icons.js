const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

function crc32(buf) {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc ^= buf[i];
    for (let j = 0; j < 8; j++) {
      crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function createChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeB = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.concat([typeB, data]);
  const crcVal = Buffer.alloc(4);
  crcVal.writeUInt32BE(crc32(crcBuf), 0);
  return Buffer.concat([len, typeB, data, crcVal]);
}

function createIcon(size) {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const ihdrChunk = createChunk('IHDR', ihdr);

  const raw = Buffer.alloc(size * (1 + size * 4));
  const cx = size / 2;
  const cy = size / 2;
  const r = size * 0.42;
  const innerR = size * 0.3;

  for (let y = 0; y < size; y++) {
    const off = y * (1 + size * 4);
    raw[off] = 0;
    for (let x = 0; x < size; x++) {
      const px = off + 1 + x * 4;
      const dx = x - cx + 0.5;
      const dy = y - cy + 0.5;
      const dist = Math.sqrt(dx * dx + dy * dy);

      if (dist <= r) {
        if (dist <= innerR) {
          raw[px] = 30; raw[px+1] = 136; raw[px+2] = 229; raw[px+3] = 255;
        } else {
          const edge = Math.min(1, (dist - innerR) / (r - innerR));
          raw[px] = Math.round(30 + edge * 10);
          raw[px+1] = Math.round(136 - edge * 40);
          raw[px+2] = Math.round(229 - edge * 60);
          raw[px+3] = 255;
        }
      } else {
        raw[px] = 0; raw[px+1] = 0; raw[px+2] = 0; raw[px+3] = 0;
      }
    }
  }

  // Draw "AT" text approximation
  const drawPixel = (x, y, cr, cg, cb) => {
    if (x >= 0 && x < size && y >= 0 && y < size) {
      const off = y * (1 + size * 4) + 1 + x * 4;
      raw[off] = cr; raw[off+1] = cg; raw[off+2] = cb; raw[off+3] = 255;
    }
  };

  const s = size / 16;
  const ox = Math.floor(cx - 3.5 * s);
  const oy = Math.floor(cy - 2.5 * s);
  const w = 255, gr = 255, b = 255;

  // "A"
  for (let i = 0; i < 3; i++) {
    drawPixel(ox + i * s, oy + 0 * s, w, gr, b);
    drawPixel(ox + (4 - i) * s, oy + 0 * s, w, gr, b);
    drawPixel(ox + i * s, oy + 1 * s, w, gr, b);
    drawPixel(ox + (4 - i) * s, oy + 1 * s, w, gr, b);
    drawPixel(ox + i * s, oy + 2 * s, w, gr, b);
    drawPixel(ox + (4 - i) * s, oy + 2 * s, w, gr, b);
  }
  for (let i = 0; i < 3; i++) {
    drawPixel(ox + i * s, oy + 3 * s, w, gr, b);
    drawPixel(ox + (4 - i) * s, oy + 3 * s, w, gr, b);
    drawPixel(ox + i * s, oy + 4 * s, w, gr, b);
    drawPixel(ox + (4 - i) * s, oy + 4 * s, w, gr, b);
  }
  for (let i = 1; i < 4; i++) {
    drawPixel(ox + i * s, oy + 2 * s, w, gr, b);
  }

  // "T"
  const tx = ox + 5 * s;
  for (let i = 0; i < 4; i++) {
    drawPixel(tx + i * s, oy + 0 * s, w, gr, b);
    drawPixel(tx + i * s, oy + 1 * s, w, gr, b);
  }
  for (let j = 2; j < 5; j++) {
    drawPixel(tx + 1.5 * s, oy + j * s, w, gr, b);
    drawPixel(tx + 2 * s, oy + j * s, w, gr, b);
  }

  const compressed = zlib.deflateSync(raw);
  const idat = createChunk('IDAT', compressed);
  const iend = createChunk('IEND', Buffer.alloc(0));
  return Buffer.concat([sig, ihdrChunk, idat, iend]);
}

const iconsDir = path.join(__dirname, '..', 'public', 'icons');
if (!fs.existsSync(iconsDir)) {
  fs.mkdirSync(iconsDir, { recursive: true });
}

[16, 48, 128].forEach(size => {
  const buf = createIcon(size);
  fs.writeFileSync(path.join(iconsDir, `icon${size}.png`), buf);
  console.log(`Generated icon${size}.png (${buf.length} bytes)`);
});