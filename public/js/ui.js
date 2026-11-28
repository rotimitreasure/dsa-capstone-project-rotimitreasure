// A tiny helper for building page elements.
//
//   el("a", { href: "event.html?id=1", class: "link", text: title })
//   el("ul", {}, [el("li", { text: "one" }), el("li", { text: "two" })])
//
// SAFETY RULE: data is only ever put on the page as TEXT (textContent or text
// nodes), never as HTML. So a title like  <img src=x onerror=alert(1)>  is
// shown as plain letters and does nothing. There is no innerHTML in this project.

const FORBIDDEN = new Set(["innerHTML", "outerHTML", "insertAdjacentHTML", "srcdoc"]);

export function el(tag, props = {}, children = []) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === null || value === false) continue;
    if (FORBIDDEN.has(key)) throw new Error(`el(): "${key}" is not allowed, use text instead`);
    if (key === "text") {
      node.textContent = String(value);
    } else if (key === "class") {
      node.className = String(value);
    } else if (key.startsWith("on")) {
      if (typeof value !== "function") throw new Error(`el(): ${key} must be a function`);
      node.addEventListener(key.slice(2).toLowerCase(), value);
    } else if ((key === "href" || key === "src") && /^\s*(javascript|data):/i.test(String(value))) {
      throw new Error(`el(): unsafe ${key}`);
    } else if (value === true) {
      node.setAttribute(key, "");
    } else {
      node.setAttribute(key, String(value));
    }
  }
  append(node, children);
  return node;
}

function append(node, children) {
  for (const child of [].concat(children)) {
    if (child === null || child === undefined || child === false) continue;
    node.append(typeof child === "object" ? child : document.createTextNode(String(child)));
  }
}

// Empty a node, then fill it again.
export function clear(node, children = []) {
  node.replaceChildren();
  append(node, children);
  return node;
}

// ---- small messages (toasts) and the confirm box ---------------------------------------------------
// A toast says what just happened and goes away by itself. It is a live region,
// so a screen reader reads it out. Text only, like everything else.
let toastBox = null;
export function toast(message, kind = "good", milliseconds = 4500) {
  if (!toastBox) {
    toastBox = el("div", { class: "toasts", role: "status", "aria-live": "polite" });
    document.body.append(toastBox);
  }
  const node = el("div", { class: `toast ${kind}`, text: message });
  toastBox.append(node);
  setTimeout(() => node.remove(), milliseconds);
}

// A <dialog> the page already contains: open it, and wait for "confirm" or "cancel".
// Resolves true when the person confirms. (Escape and the cancel button resolve false.)
export function askDialog(dialog, { onOpen } = {}) {
  return new Promise((resolve) => {
    const finish = () => {
      dialog.removeEventListener("close", finish);
      resolve(dialog.returnValue === "confirm");
    };
    dialog.returnValue = "cancel";
    dialog.addEventListener("close", finish);
    if (onOpen) onOpen();
    dialog.showModal();
  });
}
