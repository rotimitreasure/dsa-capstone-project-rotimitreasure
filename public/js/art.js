// Poster artwork for events. We have no photo for an event, so each one gets its own
// picture, drawn from its id: the same event always looks the same, and different
// events look different. (To use real photos later, put them in public/img and show an <img> instead.)
// Drawn with SVG shapes only: no network, no scripts from elsewhere.

const NS = "http://www.w3.org/2000/svg";
const PALETTES = [
  ["#ff4f5e", "#ffb347", "#2a0f3d"],
  ["#5b3df5", "#35d4ff", "#150f3a"],
  ["#00b894", "#ffe66d", "#06303a"],
  ["#ff6fb1", "#8a5cff", "#27103f"],
  ["#ff8a3d", "#ff3d6e", "#2c0f2a"],
  ["#3d8bff", "#a8ff78", "#0d1d44"],
];

// A small, steady hash: the same text always gives the same number.
export function hashText(text) {
  let hash = 2166136261;
  for (const char of String(text)) hash = Math.imul(hash ^ char.codePointAt(0), 16777619) >>> 0;
  return hash;
}

function svg(tag, attrs = {}, children = []) {
  const node = document.createElementNS(NS, tag);
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, String(value));
  for (const child of children) node.append(child);
  return node;
}

// -> an <svg> element, 160 x 100 units, scaled by the page.
export function posterArt(seed, { label = "" } = {}) {
  const hash = hashText(seed);
  const [a, b, dark] = PALETTES[hash % PALETTES.length];
  const motif = (hash >>> 3) % 5;
  const id = `g${hash.toString(36)}`;
  const r = (n, span) => ((hash >>> n) % span);

  const shapes = [];
  if (motif === 0) { // sunburst
    for (let i = 0; i < 14; i += 1) {
      const angle = (i / 14) * Math.PI * 2;
      const x = 110 + Math.cos(angle) * 140;
      const y = 40 + Math.sin(angle) * 140;
      shapes.push(svg("path", { d: `M110 40 L${x.toFixed(1)} ${y.toFixed(1)} L${(110 + Math.cos(angle + 0.12) * 140).toFixed(1)} ${(40 + Math.sin(angle + 0.12) * 140).toFixed(1)} Z`, fill: "#fff", opacity: i % 2 ? 0.1 : 0.2 }));
    }
    shapes.push(svg("circle", { cx: 110, cy: 40, r: 22, fill: b }));
  } else if (motif === 1) { // rings
    for (let i = 6; i >= 1; i -= 1) shapes.push(svg("circle", { cx: 40 + r(5, 90), cy: 55, r: i * 15, fill: "none", stroke: "#fff", "stroke-width": 3, opacity: 0.08 + i * 0.05 }));
    shapes.push(svg("circle", { cx: 120, cy: 38, r: 16, fill: b }));
  } else if (motif === 2) { // waves
    for (let i = 0; i < 5; i += 1) {
      const y = 30 + i * 14;
      shapes.push(svg("path", { d: `M-10 ${y} C 30 ${y - 18}, 60 ${y + 18}, 100 ${y} S 160 ${y - 14}, 180 ${y} V110 H-10 Z`, fill: i % 2 ? a : b, opacity: 0.22 + i * 0.1 }));
    }
    shapes.push(svg("circle", { cx: 125, cy: 28, r: 15, fill: "#fff", opacity: 0.9 }));
  } else if (motif === 3) { // dots
    for (let row = 0; row < 7; row += 1) {
      for (let col = 0; col < 12; col += 1) {
        shapes.push(svg("circle", { cx: 8 + col * 14, cy: 8 + row * 14, r: 1.5 + ((row * col + r(2, 7)) % 4), fill: "#fff", opacity: 0.18 + ((row + col) % 3) * 0.12 }));
      }
    }
    shapes.push(svg("rect", { x: 96, y: 22, width: 44, height: 44, rx: 10, fill: b, transform: "rotate(14 118 44)" }));
  } else { // diagonal bands
    for (let i = 0; i < 6; i += 1) shapes.push(svg("rect", { x: -40 + i * 38, y: -20, width: 18, height: 160, fill: i % 2 ? a : b, opacity: 0.3, transform: "rotate(28 80 50)" }));
    shapes.push(svg("circle", { cx: 40 + r(7, 80), cy: 70, r: 20, fill: "#fff", opacity: 0.85 }));
  }

  const root = svg("svg", { viewBox: "0 0 160 100", preserveAspectRatio: "xMidYMid slice", role: label ? "img" : "presentation", "aria-hidden": label ? "false" : "true" }, [
    svg("defs", {}, [svg("linearGradient", { id, x1: 0, y1: 0, x2: 1, y2: 1 }, [
      svg("stop", { offset: "0%", "stop-color": a }), svg("stop", { offset: "100%", "stop-color": dark }),
    ])]),
    svg("rect", { width: 160, height: 100, fill: `url(#${id})` }),
    ...shapes,
  ]);
  if (label) root.setAttribute("aria-label", label);
  return root;
}

// The picture for an event: the organizer's own photo when there is one, otherwise the drawn artwork.
// `alt` is empty for a picture that only decorates a card whose title is already next to it.
export function eventPicture(event, { alt = "" } = {}) {
  if (event.imageUrl) {
    const img = document.createElement("img");
    img.src = event.imageUrl;
    img.alt = alt;
    img.loading = "lazy";
    img.decoding = "async";
    img.addEventListener("error", () => img.replaceWith(posterArt(event.id, { label: alt }))); // a broken picture falls back to the artwork
    return img;
  }
  return posterArt(event.id, { label: alt });
}
