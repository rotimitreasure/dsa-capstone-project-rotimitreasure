// The menu at the top of every page. What it shows depends on who is logged in.
// (Hiding a link is only for convenience: the server checks everything again.)
// On a phone the links fold into a Menu button.
import { el, clear } from "./ui.js";
import { getUser, clearSession } from "./session.js";

export function renderNav(container = document.getElementById("site-nav")) {
  if (!container) return;
  const user = getUser();
  const here = location.pathname.split("/").pop() || "index.html";
  const link = (href, text, extra = {}) => el("a", { href, text, "aria-current": here === href ? "page" : false, ...extra });

  const items = [link("index.html", "Events")];
  if (user) {
    items.push(link("tickets.html", "My tickets"));
    if (user.role === "organizer") items.push(link("organizer.html", "Organizer"));
    if (user.role === "staff") items.push(link("checkin.html", "Door check-in"));
    items.push(el("span", { class: "who", text: user.email }));
    items.push(el("button", {
      type: "button", class: "secondary small", text: "Log out",
      onclick: () => { clearSession(); location.assign("index.html"); },
    }));
  } else {
    items.push(link("login.html", "Log in"));
    items.push(link("login.html?mode=signup", "Sign up", { class: "nav-cta" }));
  }

  const links = el("div", { class: "nav-links", id: "nav-links" }, items);
  const toggle = el("button", {
    type: "button", class: "nav-toggle", text: "Menu", "aria-expanded": "false", "aria-controls": "nav-links",
    onclick: () => {
      const open = links.classList.toggle("open");
      toggle.setAttribute("aria-expanded", String(open));
    },
  });
  clear(container, [toggle, links]);
}
