// A small QR code encoder, written for this project (no outside packages).
//
// It makes QR versions 1 to 5, byte mode, error correction level L: enough for
// up to 106 characters. A ticket code is 71 characters, so it fits in version 5.
// Everything here is pure maths on arrays, so it also runs in Node and is tested there.
//
//   const qr = encodeQr("hello");        // { size, version, modules }  modules[row][col] === true is dark
//   qrSvg("hello", { label: "..." })     // an <svg> element, in the browser

// version -> [data codewords, error-correction codewords]. Level L, one block each.
const VERSIONS = { 1: [19, 7], 2: [34, 10], 3: [55, 15], 4: [80, 20], 5: [108, 26] };
export const MAX_BYTES = 106;

// ---- Reed-Solomon error correction over GF(256) ------------------------------------------
const EXP = new Array(512);
const LOG = new Array(256);
(() => {
  let x = 1;
  for (let i = 0; i < 255; i += 1) {
    EXP[i] = x;
    LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i += 1) EXP[i] = EXP[i - 255];
})();
const mul = (a, b) => (a === 0 || b === 0 ? 0 : EXP[LOG[a] + LOG[b]]);

function generator(degree) {
  let poly = [1];
  for (let i = 0; i < degree; i += 1) {
    const next = new Array(poly.length + 1).fill(0);
    for (let j = 0; j < poly.length; j += 1) {
      next[j] ^= poly[j];
      next[j + 1] ^= mul(poly[j], EXP[i]);
    }
    poly = next;
  }
  return poly;
}

function errorCorrection(data, degree) {
  const gen = generator(degree);
  const rest = new Array(degree).fill(0);
  for (const byte of data) {
    const factor = byte ^ rest.shift();
    rest.push(0);
    for (let i = 0; i < degree; i += 1) rest[i] ^= mul(gen[i + 1], factor);
  }
  return rest;
}

// ---- turning text into codewords ---------------------------------------------------------------
function toBytes(text) {
  return [...new TextEncoder().encode(String(text))];
}

function dataCodewords(bytes, capacity) {
  const bits = [];
  const push = (value, count) => { for (let i = count - 1; i >= 0; i -= 1) bits.push((value >>> i) & 1); };
  push(0b0100, 4); // byte mode
  push(bytes.length, 8); // character count (8 bits for versions 1 to 9)
  for (const byte of bytes) push(byte, 8);
  push(0, Math.min(4, capacity * 8 - bits.length)); // terminator
  while (bits.length % 8 !== 0) bits.push(0);
  const words = [];
  for (let i = 0; i < bits.length; i += 8) words.push(parseInt(bits.slice(i, i + 8).join(""), 2));
  for (let pad = 0xec; words.length < capacity; pad ^= 0xec ^ 0x11) words.push(pad);
  return words;
}

// ---- drawing the grid -----------------------------------------------------------------------------
function makeGrid(size) {
  return {
    size,
    modules: Array.from({ length: size }, () => new Array(size).fill(false)),
    isFunction: Array.from({ length: size }, () => new Array(size).fill(false)),
  };
}

function setFunction(grid, x, y, dark) {
  grid.modules[y][x] = dark;
  grid.isFunction[y][x] = true;
}

function drawFinder(grid, cx, cy) {
  for (let dy = -4; dy <= 4; dy += 1) {
    for (let dx = -4; dx <= 4; dx += 1) {
      const x = cx + dx;
      const y = cy + dy;
      if (x < 0 || y < 0 || x >= grid.size || y >= grid.size) continue;
      const distance = Math.max(Math.abs(dx), Math.abs(dy));
      setFunction(grid, x, y, distance !== 2 && distance !== 4);
    }
  }
}

function drawAlignment(grid, cx, cy) {
  for (let dy = -2; dy <= 2; dy += 1) {
    for (let dx = -2; dx <= 2; dx += 1) setFunction(grid, cx + dx, cy + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
  }
}

function drawFunctionPatterns(grid, version) {
  const { size } = grid;
  for (let i = 0; i < size; i += 1) { // timing patterns
    setFunction(grid, 6, i, i % 2 === 0);
    setFunction(grid, i, 6, i % 2 === 0);
  }
  drawFinder(grid, 3, 3);
  drawFinder(grid, size - 4, 3);
  drawFinder(grid, 3, size - 4);
  if (version >= 2) drawAlignment(grid, size - 7, size - 7);
  drawFormat(grid, 0); // reserve the format areas (the real bits are drawn after masking)
}

const bit = (value, index) => ((value >>> index) & 1) === 1;

// Error correction level L is "01". The 15 format bits are protected by a BCH code.
function drawFormat(grid, mask) {
  const data = (0b01 << 3) | mask;
  let rest = data;
  for (let i = 0; i < 10; i += 1) rest = (rest << 1) ^ ((rest >>> 9) * 0x537);
  const bits = ((data << 10) | rest) ^ 0x5412;
  const { size } = grid;
  for (let i = 0; i <= 5; i += 1) setFunction(grid, 8, i, bit(bits, i));
  setFunction(grid, 8, 7, bit(bits, 6));
  setFunction(grid, 8, 8, bit(bits, 7));
  setFunction(grid, 7, 8, bit(bits, 8));
  for (let i = 9; i < 15; i += 1) setFunction(grid, 14 - i, 8, bit(bits, i));
  for (let i = 0; i < 8; i += 1) setFunction(grid, size - 1 - i, 8, bit(bits, i));
  for (let i = 8; i < 15; i += 1) setFunction(grid, 8, size - 15 + i, bit(bits, i));
  setFunction(grid, 8, size - 8, true); // the always-dark module
}

function placeData(grid, codewords) {
  const { size } = grid;
  let index = 0;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5; // skip the timing column
    for (let vertical = 0; vertical < size; vertical += 1) {
      for (let j = 0; j < 2; j += 1) {
        const x = right - j;
        const upward = ((right + 1) & 2) === 0;
        const y = upward ? size - 1 - vertical : vertical;
        if (!grid.isFunction[y][x] && index < codewords.length * 8) {
          grid.modules[y][x] = bit(codewords[index >>> 3], 7 - (index & 7));
          index += 1;
        }
      }
    }
  }
}

const MASKS = [
  (x, y) => (x + y) % 2 === 0,
  (x, y) => y % 2 === 0,
  (x) => x % 3 === 0,
  (x, y) => (x + y) % 3 === 0,
  (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0,
  (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
  (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0,
  (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0,
];

function applyMask(grid, mask) {
  for (let y = 0; y < grid.size; y += 1) {
    for (let x = 0; x < grid.size; x += 1) {
      if (!grid.isFunction[y][x] && MASKS[mask](x, y)) grid.modules[y][x] = !grid.modules[y][x];
    }
  }
}

// The four penalty rules of the standard: the lower, the easier to scan.
function penalty(modules) {
  const size = modules.length;
  let score = 0;
  const lines = [];
  for (let i = 0; i < size; i += 1) {
    lines.push(modules[i]);
    lines.push(modules.map((row) => row[i]));
  }
  for (const line of lines) {
    let run = 1;
    for (let i = 1; i <= size; i += 1) {
      if (i < size && line[i] === line[i - 1]) run += 1;
      else { if (run >= 5) score += 3 + (run - 5); run = 1; }
    }
    const text = line.map((dark) => (dark ? "1" : "0")).join("");
    for (const pattern of ["10111010000", "00001011101"]) {
      for (let at = text.indexOf(pattern); at !== -1; at = text.indexOf(pattern, at + 1)) score += 40;
    }
  }
  for (let y = 0; y < size - 1; y += 1) {
    for (let x = 0; x < size - 1; x += 1) {
      const color = modules[y][x];
      if (color === modules[y][x + 1] && color === modules[y + 1][x] && color === modules[y + 1][x + 1]) score += 3;
    }
  }
  const dark = modules.flat().filter(Boolean).length;
  score += Math.floor(Math.abs((dark * 20) / (size * size) - 10)) * 10;
  return score;
}

// ---- the public function ----------------------------------------------------------------------------------
export function encodeQr(text) {
  const bytes = toBytes(text);
  const version = Object.keys(VERSIONS).map(Number).find((v) => bytes.length <= VERSIONS[v][0] - 2);
  if (!version) throw new RangeError(`That text is too long for this QR encoder (${bytes.length} bytes, at most ${MAX_BYTES}).`);
  const [capacity, ecLength] = VERSIONS[version];
  const data = dataCodewords(bytes, capacity);
  const codewords = [...data, ...errorCorrection(data, ecLength)];

  let best = null;
  for (let mask = 0; mask < 8; mask += 1) {
    const grid = makeGrid(17 + 4 * version);
    drawFunctionPatterns(grid, version);
    placeData(grid, codewords);
    applyMask(grid, mask);
    drawFormat(grid, mask);
    const score = penalty(grid.modules);
    if (best === null || score < best.score) best = { score, grid };
  }
  return { version, size: best.grid.size, modules: best.grid.modules };
}

// One SVG path for all the dark squares (`quiet` = the empty border, 4 squares is the standard).
export function qrPath(qr, quiet = 4) {
  const parts = [];
  qr.modules.forEach((row, y) => {
    let x = 0;
    while (x < qr.size) {
      if (!row[x]) { x += 1; continue; }
      let end = x;
      while (end < qr.size && row[end]) end += 1;
      parts.push(`M${x + quiet} ${y + quiet}h${end - x}v1h${-(end - x)}z`);
      x = end;
    }
  });
  return parts.join("");
}

// An <svg> element for the page. A white background is part of it, so it scans in dark mode too.
export function qrSvg(text, { label = "QR code", quiet = 4 } = {}) {
  const qr = encodeQr(text);
  const total = qr.size + quiet * 2;
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", `0 0 ${total} ${total}`);
  svg.setAttribute("role", "img");
  svg.setAttribute("aria-label", label);
  svg.setAttribute("shape-rendering", "crispEdges");
  svg.setAttribute("class", "qr");
  const background = document.createElementNS(ns, "rect");
  background.setAttribute("width", String(total));
  background.setAttribute("height", String(total));
  background.setAttribute("fill", "#ffffff");
  const path = document.createElementNS(ns, "path");
  path.setAttribute("d", qrPath(qr, quiet));
  path.setAttribute("fill", "#000000");
  svg.append(background, path);
  return svg;
}
