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
const rel = (file) => path.relative(PUBLIC, file).split(path.sep).join("/");
const readPublic = (name) => read(path.join(PUBLIC, name));

test("the website has all its pages and scripts, and no fake data is left", () => {
  const wanted = ["index.html", "event.html", "login.html", "tickets.html", "organizer.html", "css/styles.css",
    "js/ui.js", "js/api.js", "js/session.js", "js/nav.js", "js/format.js", "js/rules.js",
    "js/pages/home.js", "js/pages/event.js", "js/pages/checkout.js", "js/pages/login.js", "js/pages/tickets.js", "js/pages/organizer.js"];
  for (const name of wanted) assert.ok(fs.existsSync(path.join(PUBLIC, name)), `missing public/${name}`);
  assert.ok(!fs.existsSync(path.join(PUBLIC, "js", "mockData.js")), "mockData.js should be gone: the real API is used now");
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

test("every link to one of our pages points at a page that exists", () => {
  const pages = htmlFiles.map((file) => path.basename(file));
  const sources = [...htmlFiles, ...jsFiles];
  for (const file of sources) {
    for (const [, target] of read(file).matchAll(/["'`(]([a-z]+\.html)(?:[?#"'`)])/g)) {
      assert.ok(pages.includes(target), `${rel(file)} links to "${target}" which does not exist`);
    }
  }
});

test("no script puts data on the page as HTML (no innerHTML and friends)", () => {
  const unsafe = /\.innerHTML|\.outerHTML|insertAdjacentHTML\s*\(|document\.write\s*\(|\beval\s*\(|new Function\s*\(/;
  for (const file of jsFiles) assert.ok(!unsafe.test(read(file)), `${rel(file)} uses an unsafe way to write HTML`);
});

test("the pages work with the Content-Security-Policy: no inline scripts, styles or handlers", () => {
  for (const file of htmlFiles) {
    const html = read(file);
    assert.ok(!/<script(?![^>]*\ssrc=)[^>]*>/i.test(html), `${rel(file)} has an inline <script>`);
    assert.ok(!/<style[\s>]/i.test(html), `${rel(file)} has an inline <style>`);
    assert.ok(!/\sstyle\s*=/i.test(html), `${rel(file)} has a style="" attribute`);
    assert.ok(!/\son[a-z]+\s*=/i.test(html), `${rel(file)} has an inline event handler like onclick=`);
  }
});

test("only api.js talks to the network, and only session.js touches storage", () => {
  for (const file of jsFiles) {
    const code = read(file);
    const name = rel(file);
    if (name !== "js/api.js") {
      assert.ok(!/\bfetch\s*\(/.test(code), `${name} must not call fetch: use api.js`);
      assert.ok(!/XMLHttpRequest|WebSocket|sendBeacon/.test(code), `${name} must not do network calls: use api.js`);
    }
    if (name !== "js/session.js") {
      assert.ok(!/localStorage|sessionStorage|document\.cookie|indexedDB/.test(code), `${name} must not touch storage: use session.js`);
    }
  }
});

test("passwords, tokens and card details are never logged", () => {
  for (const file of jsFiles) {
    for (const [line] of read(file).matchAll(/console\.\w+\([^\n]*\)/g)) {
      assert.ok(!/password|token|cvc|card|number/i.test(line), `${rel(file)} logs something sensitive: ${line}`);
    }
  }
});

test("only a payment TOKEN is sent to the api, never the card number", () => {
  const checkout = readPublic("js/pages/checkout.js");
  assert.match(checkout, /pay\([^)]*tokenizeCard\(/s, "pay() must be given tokenizeCard(...)");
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

test("password and email boxes are the right kind, with autocomplete hints", () => {
  const html = readPublic("login.html");
  assert.equal((html.match(/type="password"/g) || []).length, 2);
  assert.match(html, /id="login-password"[^>]*autocomplete="current-password"/);
  assert.match(html, /id="signup-password"[^>]*autocomplete="new-password"/);
  assert.equal((html.match(/type="email"[^>]*autocomplete="email"/g) || []).length, 2);
  assert.ok(!/password[^>]*value=/i.test(html), "a password box must never be pre-filled");
});

test("each page declares its language, a title and the phone viewport, a skip link and the menu", () => {
  for (const file of htmlFiles) {
    const html = read(file);
    assert.match(html, /<html lang="en"/);
    assert.match(html, /<title>[^<]+<\/title>/);
    assert.match(html, /<meta name="viewport" content="width=device-width, initial-scale=1"/);
    assert.match(html, /class="skip-link"/, `${rel(file)}: needs a skip link`);
    assert.match(html, /<main/);
    assert.match(html, /<nav id="site-nav"[^>]*aria-label=/, `${rel(file)}: needs the menu`);
  }
  for (const page of ["index.html", "login.html", "tickets.html", "organizer.html"]) {
    assert.equal((readPublic(page).match(/<h1\b/g) || []).length, 1, `${page} needs exactly one h1`);
  }
});

test("the whole-card tap link is only on the home page cards, never on cards with buttons or forms", () => {
  const css = readPublic("css/styles.css");
  assert.match(css, /\.card-link h3 a::after/);
  assert.ok(!/(^|\n)\.card h3 a::after/.test(css), "the overlay must not apply to every card");
  assert.match(readPublic("js/pages/home.js"), /card card-link/);
  for (const page of ["tickets.js", "organizer.js"]) assert.ok(!/card-link/.test(readPublic(`js/pages/${page}`)), `${page} has buttons inside its cards`);
});

test("the stylesheet keeps focus visible, honours [hidden] and reduced motion", () => {
  const css = readPublic("css/styles.css");
  assert.match(css, /:focus-visible/);
  assert.match(css, /\[hidden\]\s*\{\s*display:\s*none\s*!important/);
  assert.match(css, /prefers-reduced-motion/);
  assert.match(css, /min-height:\s*44px/);
});

test("the server hands out every website file with the right content type, and pages carry the safety headers", async () => {
  const server = createApp({ router: createRouter(), publicDir: PUBLIC, logger: () => {} });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const base = `http://127.0.0.1:${server.address().port}`;
    const expected = { ".js": /text\/javascript/, ".css": /text\/css/, ".html": /text\/html/ };
    for (const file of files) {
      const type = expected[path.extname(file)];
      if (!type) continue;
      const res = await fetch(`${base}/${rel(file)}`);
      assert.equal(res.status, 200, rel(file));
      assert.match(res.headers.get("content-type"), type, rel(file)); // a wrong type makes browsers refuse ES modules
      if (file.endsWith(".html")) {
        const csp = res.headers.get("content-security-policy");
        assert.match(csp, /default-src 'self'/, rel(file));
        assert.match(csp, /script-src 'self'/, rel(file));
        assert.match(csp, /frame-ancestors 'none'/, rel(file));
        assert.match(csp, /object-src 'none'/, rel(file));
        assert.equal(res.headers.get("x-frame-options"), "DENY");
        assert.equal(res.headers.get("referrer-policy"), "no-referrer");
      }
    }
    assert.match(await (await fetch(`${base}/`)).text(), /Find an event/);
    assert.equal((await fetch(`${base}/event.html?id=anything`)).status, 200);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
