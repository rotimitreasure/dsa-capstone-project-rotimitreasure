// Who is logged in, kept in the browser between pages.
//
// We keep { token, user } in localStorage. The token is a signed pass the
// server gave us at login; it stops working by itself when it expires.
// IMPORTANT: this is only for SHOWING the right buttons. The server checks the
// token and the role again on EVERY request, so editing this by hand gains nothing.
//
// Safety note: anything stored here can be read by a script running on the page.
// That is why no page ever puts data on the screen as HTML (see ui.js), and why
// the server sends a Content-Security-Policy that only allows our own scripts.

const KEY = "ticketing.session";

function memoryStorage() {
  const data = new Map();
  return {
    getItem: (key) => (data.has(key) ? data.get(key) : null),
    setItem: (key, value) => void data.set(key, String(value)),
    removeItem: (key) => void data.delete(key),
  };
}

function browserStorage() {
  try {
    const storage = globalThis.localStorage;
    storage.getItem(KEY); // some browsers refuse (private mode)
    return storage;
  } catch {
    return memoryStorage();
  }
}

// When does this token stop working? (seconds). Only for the screen: the server decides for real.
export function tokenExpiry(token) {
  try {
    const part = String(token).split(".")[1];
    const exp = JSON.parse(atob(part.replace(/-/g, "+").replace(/_/g, "/"))).exp;
    return Number.isFinite(exp) ? exp : null;
  } catch {
    return null;
  }
}

const isText = (value) => typeof value === "string" && value !== "";

// `storage` may be a storage, or a function that makes one (so nothing is touched until needed).
export function createSession(storage = browserStorage, now = () => Date.now()) {
  let store = null;
  const getStore = () => (store ??= (typeof storage === "function" ? storage() : storage) ?? memoryStorage());

  function clear() {
    try { getStore().removeItem(KEY); } catch { /* nothing to do */ }
  }

  function get() {
    try {
      const saved = JSON.parse(getStore().getItem(KEY));
      const { token, user } = saved ?? {};
      if (!isText(token) || !user || !isText(user.id) || !isText(user.email) || !isText(user.role)) return null;
      const expires = tokenExpiry(token);
      if (expires === null || expires * 1000 <= now()) { clear(); return null; } // expired: log out quietly
      return { token, user: { id: user.id, email: user.email, role: user.role } };
    } catch {
      return null;
    }
  }

  function set(token, user) {
    try { getStore().setItem(KEY, JSON.stringify({ token, user })); } catch { /* storage full or blocked */ }
  }

  return {
    get, set, clear,
    getToken: () => get()?.token ?? null,
    getUser: () => get()?.user ?? null,
    isLoggedIn: () => get() !== null,
  };
}

const session = createSession();
export const getSession = session.get;
export const setSession = session.set;
export const clearSession = session.clear;
export const getToken = session.getToken;
export const getUser = session.getUser;
export const isLoggedIn = session.isLoggedIn;

// After logging in, where do we go? ONLY to one of our own pages, never to
// an address someone put in the link (that would be an "open redirect").
export function safeNext(value, fallback = "index.html") {
  if (typeof value !== "string" || value.length > 200) return fallback;
  if (!/^[A-Za-z0-9_-]+\.html(\?[A-Za-z0-9_=&.%-]*)?$/.test(value)) return fallback;
  if (value.startsWith("login.html")) return fallback; // do not bounce back to the login page
  return value;
}

export function goToLogin(returnTo = location.pathname.split("/").pop() + location.search) {
  location.assign(`login.html?next=${encodeURIComponent(safeNext(returnTo))}`);
}
