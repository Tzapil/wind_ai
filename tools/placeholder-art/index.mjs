import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';
import { Buffer } from 'node:buffer';
import process from 'node:process';
import { loadTables } from '../databuild/tables.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const output = resolve(root, 'packages/client/public/assets');
const balance = JSON.parse(await readFile(resolve(root, 'data/balance.json'), 'utf8'));
const { goods, ports } = await loadTables(resolve(root, 'data'), balance.marketTargets);
const goodNames = JSON.parse(await readFile(resolve(root, 'packages/client/locales/ru/goods.json'), 'utf8'));
const portNames = JSON.parse(await readFile(resolve(root, 'packages/client/locales/ru/ports.json'), 'utf8'));
const manifest = {};
const sailColorArg = process.argv.find((arg) => arg.startsWith('--sail-color='));
const sailColor = sailColorArg?.slice('--sail-color='.length) ?? '#f4dfad';
if (!/^#[0-9a-fA-F]{6}$/.test(sailColor)) throw new Error('Sail color must be #RRGGBB');

const palette = {
  ink: '#293b4b', gold: '#d0a45c', paper: '#e9d7af', light: '#f8ebca',
  timber: '#8a5d3e', sea: '#587e8b', olive: '#71806a', rose: '#ae765f',
};
const categoryColors = { 1: '#ad754f', 2: '#668878', 3: '#6c7fa1', 4: '#ad765b' };
const nationColors = {
  neutral: ['#b7a37f', '#617b83'], ottoman: ['#b08a74', '#557b77'],
  italian: ['#b9a083', '#668393'], spanish: ['#c0a078', '#5a8192'],
  french: ['#b9a986', '#5e8294'], portuguese: ['#c2ab84', '#5a8591'],
};

function rgb(hex) {
  return [1, 3, 5].map((index) => Number.parseInt(hex.slice(index, index + 2), 16));
}
function blend(a, b, amount) {
  const first = rgb(a); const second = rgb(b);
  return first.map((value, index) => Math.round(value + (second[index] - value) * amount));
}
class Canvas {
  constructor(width, height) { this.width = width; this.height = height; this.data = Buffer.alloc(width * height * 4); }
  pixel(x, y, color) {
    x = Math.floor(x); y = Math.floor(y);
    if (x < 0 || y < 0 || x >= this.width || y >= this.height) return;
    const rgba = typeof color === 'string' ? rgb(color) : color;
    const index = (y * this.width + x) * 4;
    for (let channel = 0; channel < 3; channel++) this.data[index + channel] = rgba[channel];
    this.data[index + 3] = rgba[3] ?? 255;
  }
  rect(x, y, width, height, color) {
    for (let py = Math.max(0, Math.floor(y)); py < Math.min(this.height, Math.ceil(y + height)); py++) {
      for (let px = Math.max(0, Math.floor(x)); px < Math.min(this.width, Math.ceil(x + width)); px++) this.pixel(px, py, color);
    }
  }
  ellipse(cx, cy, rx, ry, color) {
    for (let y = Math.max(0, Math.floor(cy - ry)); y < Math.min(this.height, Math.ceil(cy + ry)); y++) {
      for (let x = Math.max(0, Math.floor(cx - rx)); x < Math.min(this.width, Math.ceil(cx + rx)); x++) {
        if (((x + 0.5 - cx) / rx) ** 2 + ((y + 0.5 - cy) / ry) ** 2 <= 1) this.pixel(x, y, color);
      }
    }
  }
  line(x1, y1, x2, y2, color, thickness = 1) {
    const steps = Math.ceil(Math.max(Math.abs(x2 - x1), Math.abs(y2 - y1)));
    for (let i = 0; i <= steps; i++) {
      const x = x1 + (x2 - x1) * i / Math.max(1, steps);
      const y = y1 + (y2 - y1) * i / Math.max(1, steps);
      this.ellipse(x, y, thickness / 2, thickness / 2, color);
    }
  }
  polygon(points, color) {
    const minY = Math.max(0, Math.floor(Math.min(...points.map((point) => point[1]))));
    const maxY = Math.min(this.height - 1, Math.ceil(Math.max(...points.map((point) => point[1]))));
    for (let y = minY; y <= maxY; y++) {
      const intersections = [];
      for (let i = 0; i < points.length; i++) {
        const a = points[i]; const b = points[(i + 1) % points.length];
        if ((a[1] <= y + 0.5 && b[1] > y + 0.5) || (b[1] <= y + 0.5 && a[1] > y + 0.5)) {
          intersections.push(a[0] + (y + 0.5 - a[1]) * (b[0] - a[0]) / (b[1] - a[1]));
        }
      }
      intersections.sort((a, b) => a - b);
      for (let i = 0; i < intersections.length; i += 2) this.rect(intersections[i], y, intersections[i + 1] - intersections[i], 1, color);
    }
  }
}

// A fixed bitmap alphabet keeps labels independent of fonts installed on the host.
const glyphs = {
  А:['01110','10001','10001','11111','10001','10001','10001'], Б:['11111','10000','10000','11110','10001','10001','11110'],
  В:['11110','10001','10001','11110','10001','10001','11110'], Г:['11111','10000','10000','10000','10000','10000','10000'],
  Д:['00111','01001','01001','01001','01001','11111','10001'], Е:['11111','10000','10000','11110','10000','10000','11111'],
  Ё:['01010','00000','11111','10000','11110','10000','11111'], Ж:['10101','10101','01110','00100','01110','10101','10101'],
  З:['11110','00001','00001','01110','00001','00001','11110'], И:['10001','10011','10101','10101','11001','10001','10001'],
  Й:['01110','00000','10011','10101','10101','11001','10001'], К:['10001','10010','10100','11000','10100','10010','10001'],
  Л:['00111','01001','01001','01001','01001','01001','10001'], М:['10001','11011','10101','10101','10001','10001','10001'],
  Н:['10001','10001','10001','11111','10001','10001','10001'], О:['01110','10001','10001','10001','10001','10001','01110'],
  П:['11111','10001','10001','10001','10001','10001','10001'], Р:['11110','10001','10001','11110','10000','10000','10000'],
  С:['01111','10000','10000','10000','10000','10000','01111'], Т:['11111','00100','00100','00100','00100','00100','00100'],
  У:['10001','10001','01010','00100','00100','01000','10000'], Ф:['00100','01110','10101','10101','01110','00100','00100'],
  Х:['10001','10001','01010','00100','01010','10001','10001'], Ц:['10010','10010','10010','10010','10010','11111','00001'],
  Ч:['10001','10001','10001','01111','00001','00001','00001'], Ш:['10101','10101','10101','10101','10101','10101','11111'],
  Щ:['10101','10101','10101','10101','10101','11111','00001'], Ы:['10001','10001','11001','10101','10101','10101','11001'],
  Ь:['10000','10000','10000','11110','10001','10001','11110'], Э:['11110','00001','00001','01111','00001','00001','11110'],
  Ю:['10010','10101','10101','11101','10101','10101','10010'], Я:['01111','10001','10001','01111','00101','01001','10001'],
  ' ':['00000','00000','00000','00000','00000','00000','00000'],
};
function label(canvas, value, x, y, scale, color) {
  const letters = [...value.toUpperCase()];
  const width = letters.length * 6 * scale - scale;
  let cursor = Math.round(x - width / 2);
  for (const letter of letters) {
    const glyph = glyphs[letter] ?? glyphs[' '];
    for (let row = 0; row < 7; row++) for (let col = 0; col < 5; col++) {
      if (glyph[row][col] === '1') canvas.rect(cursor + col * scale, y + row * scale, scale, scale, color);
    }
    cursor += 6 * scale;
  }
}

const crcTable = Array.from({ length: 256 }, (_, index) => {
  let value = index;
  for (let i = 0; i < 8; i++) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
  return value >>> 0;
});
function chunk(type, payload) {
  const name = Buffer.from(type);
  let crc = 0xffffffff;
  for (const byte of Buffer.concat([name, payload])) crc = crcTable[(crc ^ byte) & 255] ^ (crc >>> 8);
  const result = Buffer.alloc(12 + payload.length);
  result.writeUInt32BE(payload.length, 0); name.copy(result, 4); payload.copy(result, 8);
  result.writeUInt32BE((crc ^ 0xffffffff) >>> 0, 8 + payload.length);
  return result;
}
function png(canvas) {
  const raw = Buffer.alloc(canvas.height * (canvas.width * 4 + 1));
  for (let y = 0; y < canvas.height; y++) canvas.data.copy(raw, y * (canvas.width * 4 + 1) + 1, y * canvas.width * 4, (y + 1) * canvas.width * 4);
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(canvas.width, 0); ihdr.writeUInt32BE(canvas.height, 4); ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}
async function save(key, canvas, options = {}) {
  const file = `${key.replaceAll('.', '-')}.png`;
  manifest[key] = { file, width: canvas.width, height: canvas.height, anchor: options.anchor ?? [0.5, 0.5], ...options };
  await writeFile(resolve(output, file), png(canvas));
}

await mkdir(output, { recursive: true });

const ship = new Canvas(192, 96);
for (let frame = 0; frame < 3; frame++) {
  const x = frame * 64;
  ship.polygon([[x + 32, 4], [x + 46, 24], [x + 44, 67], [x + 38, 86], [x + 32, 92], [x + 26, 86], [x + 20, 67], [x + 18, 24]], palette.ink);
  ship.polygon([[x + 32, 8], [x + 42, 26], [x + 40, 67], [x + 32, 86], [x + 24, 67], [x + 22, 26]], palette.timber);
  ship.ellipse(x + 32, 28, 8, 5, palette.paper); ship.ellipse(x + 32, 67, 7, 10, palette.paper);
  ship.line(x + 32, 16, x + 32, 80, palette.ink, 2);
  for (const mast of [34, 61]) {
    ship.ellipse(x + 32, mast, 3, 3, palette.ink);
    if (frame > 0) {
      const reach = frame === 1 ? 9 : 15;
      ship.polygon([[x + 32, mast - 10], [x + 32 + reach, mast], [x + 32, mast + 10]], sailColor);
      ship.line(x + 32, mast - 10, x + 32 + reach, mast, palette.gold);
    }
  }
}
await save('ship.tartana.top', ship, { frames: { width: 64, height: 96, count: 3 } });

for (const good of goods) {
  const canvas = new Canvas(48, 48); const color = categoryColors[good.category];
  canvas.ellipse(24, 24, 22, 22, palette.ink); canvas.ellipse(24, 24, 19, 19, palette.gold);
  canvas.ellipse(24, 24, 16, 16, color);
  label(canvas, goodNames[`goods.${good.id}.name`].slice(0, 1), 24, 14, 3, palette.light);
  await save(`good.${good.id}.icon`, canvas);
}

for (const port of ports) {
  const canvas = new Canvas(640, 360);
  const [sky, water] = nationColors[port.nation];
  for (let y = 0; y < 360; y++) canvas.rect(0, y, 640, 1, blend(sky, water, Math.min(1, y / 360)));
  canvas.ellipse(500, 80, 38, 38, palette.light);
  canvas.rect(0, 235, 640, 125, palette.sea);
  for (let i = 0; i < 20; i++) canvas.line(i * 37, 250 + i % 4 * 22, i * 37 + 19, 250 + i % 4 * 22, '#8db0ac', 2);
  canvas.polygon([[0, 245], [0, 205], [88, 197], [125, 216], [220, 204], [310, 221], [400, 200], [490, 212], [570, 195], [640, 209], [640, 245]], palette.ink);
  for (let i = 0; i < 13; i++) {
    const x = 15 + i * 48; const height = 35 + (i * 17 % 39);
    canvas.rect(x, 216 - height, 34, height, palette.paper);
    canvas.polygon([[x - 4, 216 - height], [x + 17, 202 - height], [x + 38, 216 - height]], palette.timber);
    canvas.rect(x + 13, 198 - height, 6, 12, palette.ink);
  }
  canvas.rect(0, 286, 640, 74, palette.ink);
  canvas.rect(10, 296, 620, 54, palette.paper);
  label(canvas, portNames[`ports.${port.id}.name`].replace(/ \(.+\)/, ''), 320, 305, 5, palette.ink);
  await save(`port.${port.id}.bg`, canvas);
}

const marker = new Canvas(32, 40);
marker.polygon([[16, 39], [4, 17], [4, 10], [9, 4], [16, 1], [23, 4], [28, 10], [28, 17]], palette.ink);
marker.ellipse(16, 14, 10, 10, palette.gold); marker.ellipse(16, 14, 6, 6, palette.light);
await save('port.marker', marker, { anchor: [0.5, 1] });

const anchorIcon = new Canvas(32, 32);
anchorIcon.ellipse(16, 5, 4, 4, palette.gold); anchorIcon.ellipse(16, 5, 2, 2, palette.ink);
anchorIcon.line(16, 9, 16, 26, palette.gold, 3); anchorIcon.line(8, 14, 24, 14, palette.gold, 3);
anchorIcon.line(16, 26, 7, 23, palette.gold, 3); anchorIcon.line(16, 26, 25, 23, palette.gold, 3);
anchorIcon.line(7, 23, 6, 18, palette.gold, 2); anchorIcon.line(25, 23, 26, 18, palette.gold, 2);
await save('ui.anchor.icon', anchorIcon);

for (const [key, center] of [['ui.frame.panel', palette.paper], ['ui.frame.button', palette.gold]]) {
  const canvas = new Canvas(48, 48);
  canvas.rect(0, 0, 48, 48, palette.ink); canvas.rect(3, 3, 42, 42, center);
  canvas.rect(7, 7, 34, 34, palette.light); canvas.rect(10, 10, 28, 28, center);
  await save(key, canvas, { nineSlice: [12, 12, 12, 12] });
}

const paper = new Canvas(256, 256); let seed = 0x50617065;
for (let y = 0; y < 256; y++) for (let x = 0; x < 256; x++) {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
  const noise = (seed >>> 26) - 32;
  paper.pixel(x, y, rgb(palette.paper).map((value) => Math.max(0, Math.min(255, value + noise))));
}
await save('map.paper.texture', paper);

const missing = new Canvas(32, 32);
missing.rect(0, 0, 32, 32, '#ff00cc'); missing.rect(3, 3, 26, 26, palette.ink);
missing.line(6, 6, 26, 26, '#ff00cc', 4); missing.line(26, 6, 6, 26, '#ff00cc', 4);
await save('ui.missing.icon', missing);

await writeFile(resolve(output, 'manifest.json'), `${JSON.stringify(Object.fromEntries(Object.entries(manifest).sort(([a], [b]) => a.localeCompare(b, 'en'))), null, 2)}\n`);
process.stdout.write(`Generated ${Object.keys(manifest).length} deterministic placeholder assets.\n`);
