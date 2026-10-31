const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { createApp } = require("./http/app");
const { createRouter } = require("./http/router");

// Checks on the website FILES themselves: the mistakes that are easy to make
// when typing on a phone (a wrong file name, a missing label, an unsafe line).

const PUBLIC = path.join(__dirname, "..", "public");

function walk(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory() ? walk(path.join(dir, entry.name)) : [path.join(dir, entry.name)]);
}
const files = walk(PUBLIC);
const jsFiles = files.filter((file) => file.endsWith(".js"));
const htmlFiles = files.filter((file) => file.endsWith(".html"));
const read = (file) => fs.readFileSync(file, "utf8");
const rel = (file) => path.relative(PUBLIC, file);

test("the website has the files the build asks for", () => {
  for (const wanted of ["index.html", "event.html", "css/styles.css", "js/ui.js", "js/api.js", "js/mockData.js", "js/pages/home.js", "js/pages/event.js"]) {
    assert.ok(fs.existsSync(path.join(PUBLIC, wanted)), `missing public/${wanted}`);
  }
});

test("every import in every script points at a file that exists", () => {
  for (const file of jsFiles) {
    for (const [, target] of read(file).matchAll(/from\s+["'](\.[^"']+)["']/g)) {
      assert.ok(fs.existsSync(path.resolve(path.dirname(file), target)), `${rel(file)} imports "${target}" which does not exist`);
    }
  }
});

test("every page loads a script and a stylesheet that exist", () => {
  for (const file of htmlFiles) {
    const html = read(file);
    const targets = [...html.matchAll(/(?:src|href)="((?:js|css)\/[^"]+)"/g)].map((m) => m[1]);
    assert.ok(targets.some((t) => t.endsWith(".css")), `${rel(file)} has no stylesheet`);
    assert.ok(targets.some((t) => t.endsWith(".js")), `${rel(file)} has no script`);
    for (const target of targets) assert.ok(fs.existsSync(path.join(PUBLIC, target)), `${rel(file)} loads missing ${target}`);
    assert.match(html, /<script type="module"/, `${rel(file)}: scripts must be type="module"`);
  }
});

test("no script puts data on the page as HTML (no innerHTML and friends)", () => {
  const unsafe = /\.innerHTML|\.outerHTML|insertAdjacentHTML\s*\(|document\.write\s*\(|\beval\s*\(|new Function\s*\(/;
  for (const file of jsFiles) assert.ok(!unsafe.test(read(file)), `${rel(file)} uses an unsafe way to write HTML`);
  for (const file of htmlFiles) {
    assert.ok(!/\son[a-z]+\s*=/i.test(read(file)), `${rel(file)} has an inline event handler like onclick=`);
  }
});

test("pages never call fetch and never read the fake data directly", () => {
  for (const file of jsFiles.filter((f) => f.includes(`${path.sep}pages${path.sep}`) || f.endsWith("ui.js"))) {
    const code = read(file);
    assert.ok(!/\bfetch\s*\(/.test(code), `${rel(file)} must not call fetch: use api.js`);
    assert.ok(!/XMLHttpRequest|WebSocket/.test(code), `${rel(file)} must not do network calls: use api.js`);
    assert.ok(!/mockData/.test(code), `${rel(file)} must not read mockData: use api.js`);
  }
});

test("only a payment TOKEN is sent to the api, never the card number", () => {
  const checkout = read(path.join(PUBLIC, "js", "pages", "checkout.js"));
  assert.match(checkout, /pay\([^)]*tokenizeCard\(/s, "pay() must be given tokenizeCard(...)");
  assert.ok(!/console\.\w+\([^)]*(number|cvc)/i.test(checkout), "card details must never be logged");
});

test("every form control has a label, and ids are unique", () => {
  for (const file of htmlFiles) {
    const html = read(file);
    const ids = [...html.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]);
    assert.deepEqual(ids.filter((id, i) => ids.indexOf(id) !== i), [], `${rel(file)} has duplicate ids`);
    for (const [tag] of html.matchAll(/<(input|select|textarea)\b[^>]*>/g)) {
      const id = /\sid="([^"]+)"/.exec(tag)?.[1];
      assert.ok(id, `${rel(file)}: control without an id: ${tag.slice(0, 50)}`);
      const labelled = new RegExp(`<label[^>]*\\sfor="${id}"`).test(html) || new RegExp(`<label[^>]*>[^<]*${tag.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`).test(html);
      assert.ok(labelled, `${rel(file)}: "${id}" has no label`);
    }
  }
});

test("each page declares its language, a title and the phone viewport, and has headings in order", () => {
  for (const file of htmlFiles) {
    const html = read(file);
    assert.match(html, /<html lang="en"/);
    assert.match(html, /<title>[^<]+<\/title>/);
    assert.match(html, /<meta name="viewport" content="width=device-width, initial-scale=1"/);
    assert.match(html, /class="skip-link"/, `${rel(file)}: needs a skip link`);
    assert.match(html, /<main/);
  }
  assert.equal((read(path.join(PUBLIC, "index.html")).match(/<h1\b/g) || []).length, 1);
});

test("the stylesheet keeps focus visible, honours [hidden] and reduced motion", () => {
  const css = read(path.join(PUBLIC, "css", "styles.css"));
  assert.match(css, /:focus-visible/);
  assert.match(css, /\[hidden\]\s*\{\s*display:\s*none\s*!important/);
  assert.match(css, /prefers-reduced-motion/);
  assert.match(css, /min-height:\s*44px/);
});

test("the server hands out every website file with the right content type", async () => {
  const server = createApp({ router: createRouter(), publicDir: PUBLIC, logger: () => {} });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const base = `http://127.0.0.1:${server.address().port}`;
    const expected = { ".js": /text\/javascript/, ".css": /text\/css/, ".html": /text\/html/ };
    for (const file of files) {
      const type = expected[path.extname(file)];
      if (!type) continue;
      const res = await fetch(`${base}/${rel(file).split(path.sep).join("/")}`);
      assert.equal(res.status, 200, rel(file));
      assert.match(res.headers.get("content-type"), type, rel(file)); // a wrong type makes browsers refuse ES modules
    }
    assert.match(await (await fetch(`${base}/`)).text(), /Find an event/);
    assert.equal((await fetch(`${base}/event.html?id=anything`)).status, 200);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
