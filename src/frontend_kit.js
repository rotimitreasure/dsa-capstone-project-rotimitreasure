// Helper for the website tests (no tests in this file).
// The website files are ES modules, but the project says "commonjs", so Node
// cannot load them in place. We copy public/js to a temporary folder that says
// "type": "module", and load them from there. Nothing in public/ has to change.

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

let copy = null;

function frontendDir() {
  if (!copy) {
    copy = fs.mkdtempSync(path.join(os.tmpdir(), "frontend-"));
    fs.cpSync(path.join(__dirname, "..", "public", "js"), path.join(copy, "js"), { recursive: true });
    fs.writeFileSync(path.join(copy, "package.json"), '{ "type": "module" }');
    process.on("exit", () => fs.rmSync(copy, { recursive: true, force: true }));
  }
  return copy;
}

// load("format.js") -> the module's exports
const load = (file) => import(pathToFileURL(path.join(frontendDir(), "js", file)).href);

module.exports = { load };
