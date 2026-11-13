// Log in, or create an account.
import { login, signup } from "../api.js";
import { setSession, getUser, safeNext } from "../session.js";
import { validateLogin, validateSignup } from "../rules.js";
import { renderNav } from "../nav.js";

const $ = (id) => document.getElementById(id);
const nextPage = () => safeNext(new URLSearchParams(location.search).get("next")); // only our own pages

function problem(error) {
  switch (error.code) {
    case "INVALID_CREDENTIALS": return "Wrong email or password.";
    case "EMAIL_TAKEN": return "That email is already registered. Try logging in instead.";
    case "VALIDATION": return "Please check your email and password. The password needs at least 8 characters.";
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
      location.assign(nextPage());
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

function init() {
  renderNav();
  const user = getUser();
  if (user) {
    $("already-text").textContent = `You are logged in as ${user.email}.`;
    $("already").hidden = false;
    $("forms").hidden = true;
    $("continue-link").setAttribute("href", nextPage());
    return;
  }
  wire("login", validateLogin, ({ email, password }) => login({ email, password }), () => ({
    email: $("login-email").value, password: $("login-password").value,
  }));
  wire("signup", validateSignup, ({ email, password, role }) => signup({ email, password, role }), () => ({
    email: $("signup-email").value, password: $("signup-password").value, role: $("signup-role").value,
  }));
}

init();
