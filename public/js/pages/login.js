// Log in, or create an account. One card with two tabs, so nobody has to scroll past a form they do not need.
import { login, signup } from "../api.js";
import { setSession, getUser, safeNext } from "../session.js";
import { validateLogin, validateSignup } from "../rules.js";
import { renderNav } from "../nav.js";
import { clear } from "../ui.js";
import { posterArt } from "../art.js";

const $ = (id) => document.getElementById(id);
const nextPage = () => safeNext(new URLSearchParams(location.search).get("next")); // only our own pages

function problem(error) {
  switch (error.code) {
    case "INVALID_CREDENTIALS": return "Wrong email or password.";
    case "EMAIL_TAKEN": return "That email is already registered. Try logging in instead.";
    case "VALIDATION": return "Please check your email and password. The password needs at least 8 characters.";
    case "RATE_LIMITED": return `Too many attempts. Please wait ${error.details?.retryAfterSeconds ?? 60} seconds and try again.`;
    case "NETWORK": return error.message;
    default: return "Something went wrong. Please try again.";
  }
}

function showFieldErrors(prefix, errors) {
  for (const field of ["email", "password"]) {
    $(`${prefix}-${field}-error`).textContent = errors[field] ?? "";
    $(`${prefix}-${field}`).setAttribute("aria-invalid", errors[field] ? "true" : "false");
  }
  const first = ["email", "password"].find((field) => errors[field]);
  if (first) $(`${prefix}-${first}`).focus();
}

// One handler for both forms: `kind` is "login" or "signup".
function wire(kind, validate, call, readValues) {
  $(`${kind}-form`).addEventListener("submit", async (event) => {
    event.preventDefault();
    $(`${kind}-error`).textContent = "";
    const values = readValues();
    const errors = validate(values);
    showFieldErrors(kind, errors);
    if (Object.keys(errors).length > 0) return;
    const button = $(`${kind}-button`);
    button.disabled = true;
    button.setAttribute("aria-busy", "true");
    try {
      const { token, user } = await call(values);
      setSession(token, user);
      location.assign(user.role === "organizer" && !new URLSearchParams(location.search).get("next") ? "organizer.html"
        : user.role === "staff" && !new URLSearchParams(location.search).get("next") ? "checkin.html" : nextPage());
      return;
    } catch (error) {
      $(`${kind}-error`).textContent = problem(error);
      $(`${kind}-password`).value = ""; // never leave a wrong password sitting there
      $(`${kind}-password`).focus();
    }
    button.disabled = false;
    button.setAttribute("aria-busy", "false");
  });
}

// ---- the two tabs ----------------------------------------------------------------------------
function showTab(name, { focus = false } = {}) {
  for (const tab of ["login", "signup"]) {
    const selected = tab === name;
    $(`tab-${tab}`).setAttribute("aria-selected", String(selected));
    $(`tab-${tab}`).tabIndex = selected ? 0 : -1;
    $(`panel-${tab}`).hidden = !selected;
  }
  document.title = `${name === "login" ? "Log in" : "Create account"} - Gatepass`;
  if (focus) $(`${name}-email`).focus();
}

function wireTabs() {
  for (const tab of ["login", "signup"]) {
    $(`tab-${tab}`).addEventListener("click", () => showTab(tab, { focus: true }));
    $(`tab-${tab}`).addEventListener("keydown", (event) => {
      if (event.key === "ArrowRight" || event.key === "ArrowLeft") {
        const other = tab === "login" ? "signup" : "login";
        showTab(other);
        $(`tab-${other}`).focus();
      }
    });
  }
  const mode = new URLSearchParams(location.search).get("mode");
  showTab(mode === "signup" ? "signup" : "login");
}

// "Show" / "Hide" for a password, because typing one on a phone is error-prone.
function wirePasswordToggles() {
  for (const button of document.querySelectorAll(".pw-toggle")) {
    button.addEventListener("click", () => {
      const input = $(button.dataset.target);
      const show = input.type === "password";
      input.type = show ? "text" : "password";
      button.textContent = show ? "Hide" : "Show";
      button.setAttribute("aria-pressed", String(show));
    });
  }
}

function init() {
  renderNav();
  const art = $("art-ticket");
  if (art) clear(art, [posterArt("gatepass-login")]);
  const user = getUser();
  if (user) {
    $("already-text").textContent = `You are logged in as ${user.email}.`;
    $("already").hidden = false;
    $("forms").hidden = true;
    $("continue-link").setAttribute("href", nextPage());
    return;
  }
  wireTabs();
  wirePasswordToggles();
  wire("login", validateLogin, ({ email, password }) => login({ email, password }), () => ({
    email: $("login-email").value, password: $("login-password").value,
  }));
  wire("signup", validateSignup, ({ email, password, role }) => signup({ email, password, role }), () => ({
    email: $("signup-email").value, password: $("signup-password").value,
    role: document.querySelector('input[name="signup-role"]:checked')?.value ?? "attendee",
  }));
}
init();
