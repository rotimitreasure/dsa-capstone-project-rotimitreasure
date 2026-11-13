// The menu at the top of every page. What it shows depends on who is logged in.
// (Hiding a link is only for convenience: the server checks everything again.)

import { el, clear } from "./ui.js";
import { getUser, clearSession } from "./session.js";

export function renderNav(container = document.getElementById("site-nav")) {
  if (!container) return;
  const user = getUser();
  const here = location.pathname.split("/").pop() || "index.html";
  const link = (href, text) => el("a", { href, text, "aria-current": here === href ? "page" : false });

  const items = [link("index.html", "Events")];
  if (user) {
    items.push(link("tickets.html", "My tickets"));
    if (user.role === "organizer") items.push(link("organizer.html", "Organizer"));
    items.push(el("span", { class: "who", text: user.email }));
    items.push(el("button", {
      type: "button", class: "secondary small", text: "Log out",
      onclick: () => { clearSession(); location.assign("index.html"); },
    }));
  } else {
    items.push(link("login.html", "Log in"));
  }
  clear(container, items);
}
