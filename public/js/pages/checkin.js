// The door: staff scan a ticket's QR code (or type the code) and see ADMIT or REJECT in big letters.
import { listStaffEvents, checkIn, listEvents, listMyStaffRequests, requestToWork, withdrawStaffRequest, ApiError } from "../api.js";
import { el, clear, toast } from "../ui.js";
import { formatTime, formatDate } from "../format.js";
import { getUser, goToLogin } from "../session.js";
import { renderNav } from "../nav.js";

const $ = (id) => document.getElementById(id);
let admitted = 0;
let busy = false;
let lastCode = "";
let lastAt = 0;

// What each refusal means, in words a person at a busy door can read in a glance.
function rejection(error) {
  switch (error.code) {
    case "INVALID_TICKET": return ["Not a real ticket", "This code is not valid. Do not let them in."];
    case "WRONG_EVENT": return ["Wrong event", "This ticket is for a different event."];
    case "DUPLICATE_SCAN": return ["Already used", error.details?.checkedInAt ? `First scanned at ${formatTime(error.details.checkedInAt)}.` : "This ticket was already scanned."];
    case "TICKET_CANCELLED": return ["Cancelled", "This booking was cancelled or refunded."];
    case "FORBIDDEN": return ["Not allowed", "You are not assigned to this event."];
    case "RATE_LIMITED": return ["Slow down", `Too many scans. Wait ${error.details?.retryAfterSeconds ?? 30} seconds.`];
    case "NETWORK": return ["No connection", error.message];
    case "UNAUTHENTICATED": return ["Logged out", "Please log in again."];
    default: return ["Could not check", "Something went wrong. Try again."];
  }
}

function showResult(kind, verdict, ...lines) {
  const box = $("door-result");
  box.className = `door-result ${kind}`;
  clear(box, [el("p", { class: "verdict", text: verdict }), ...lines.filter(Boolean).map((text) => el("p", { text }))]);
  if (navigator.vibrate) navigator.vibrate(kind === "admit" ? 60 : [120, 60, 120]);
}

async function submitCode(rawCode) {
  const code = String(rawCode).trim();
  if (code === "" || busy) return;
  if (code === lastCode && Date.now() - lastAt < 2500) return; // the camera sees one code many times a second
  lastCode = code;
  lastAt = Date.now();
  busy = true;
  $("door-button").disabled = true;
  try {
    const { checkin } = await checkIn($("door-event").value, code);
    admitted += checkin.quantity;
    $("door-count").textContent = String(admitted);
    showResult("admit", "Let them in", `${checkin.quantity} x ${checkin.tierName ?? "ticket"}`, `Booking ${checkin.reference}`);
    $("door-code").value = "";
  } catch (error) {
    if (error instanceof ApiError && error.code === "UNAUTHENTICATED") return goToLogin("checkin.html");
    if (!(error instanceof ApiError)) console.error(error);
    const [verdict, detail] = error instanceof ApiError ? rejection(error) : rejection({ code: "?" });
    showResult("reject", verdict, detail);
  } finally {
    busy = false;
    $("door-button").disabled = false;
    $("door-code").focus();
  }
}

// ---- the camera (only where the browser can read QR codes itself) ------------------------------------------------
let stream = null;
let scanTimer = null;

async function startCamera() {
  const detector = new globalThis.BarcodeDetector({ formats: ["qr_code"] });
  try {
    stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" } });
  } catch {
    showResult("reject", "Camera blocked", "Allow the camera in your browser, or type the code instead.");
    return;
  }
  const video = $("camera-video");
  video.srcObject = stream;
  await video.play();
  $("camera-box").hidden = false;
  $("camera-button").textContent = "Stop camera";
  scanTimer = setInterval(async () => {
    try {
      const [found] = await detector.detect(video);
      if (found?.rawValue) submitCode(found.rawValue);
    } catch { /* a frame that could not be read: try the next one */ }
  }, 300);
}

function stopCamera() {
  clearInterval(scanTimer);
  for (const track of stream?.getTracks() ?? []) track.stop();
  stream = null;
  $("camera-box").hidden = true;
  $("camera-button").textContent = "Scan with camera";
}

// ---- find events to work: ask, wait for the organizer, or withdraw ---------------------------------------------------
async function loadWork() {
  $("work-list").setAttribute("aria-busy", "true");
  try {
    const [{ events }, { requests }, mine] = await Promise.all([listEvents({}), listMyStaffRequests(), listStaffEvents()]);
    const assigned = new Set(mine.events.map((event) => event.id));
    const byEvent = new Map(requests.map((request) => [request.eventId, request]));
    const upcoming = events.filter((event) => new Date(event.startsAt) > new Date()); // nobody works an event that has started
    clear($("work-list"), upcoming.map((event) => workRow(event, assigned.has(event.id), byEvent.get(event.id))));
    const waiting = requests.filter((request) => request.status === "PENDING").length;
    $("work-count").textContent = upcoming.length === 0 ? "There are no upcoming events yet." : `${upcoming.length} upcoming event${upcoming.length === 1 ? "" : "s"}${waiting ? `, ${waiting} request${waiting === 1 ? "" : "s"} waiting for an answer` : ""}`;
  } catch (error) {
    if (error instanceof ApiError && error.code === "UNAUTHENTICATED") return goToLogin("checkin.html");
    $("work-count").textContent = error.code === "NETWORK" ? error.message : "We could not load the events. Please try again.";
  } finally {
    $("work-list").setAttribute("aria-busy", "false");
  }
}

function workRow(event, isAssigned, request) {
  let state;
  if (isAssigned) {
    state = [el("span", { class: "badge badge-ok", text: "You work this event" })];
  } else if (request?.status === "PENDING") {
    state = [
      el("span", { class: "badge badge-few", text: "Waiting for the organizer" }),
      el("button", { type: "button", class: "secondary small", text: "Withdraw", "aria-label": `Withdraw your request for ${event.title}`, onclick: (click) => act(click.currentTarget, () => withdrawStaffRequest(request.id), "Request withdrawn.") }),
    ];
  } else {
    state = [
      request?.status === "DECLINED" ? el("span", { class: "badge badge-soldout", text: "Declined" }) : null,
      el("button", { type: "button", class: "small", text: request?.status === "DECLINED" ? "Ask again" : "Ask to work this event", "aria-label": `Ask to work ${event.title}`, onclick: (click) => act(click.currentTarget, () => requestToWork(event.id), `Asked. The organizer of ${event.title} will see your request.`) }),
    ];
  }
  return el("li", { class: "work-item" }, [
    el("div", {}, [el("strong", { text: event.title }), el("p", { class: "meta", text: `${formatDate(event.startsAt)} - ${event.venue}, ${event.city}` })]),
    el("div", { class: "work-state" }, state),
  ]);
}

async function act(button, action, success) {
  button.disabled = true;
  button.setAttribute("aria-busy", "true");
  try {
    await action();
    toast(success);
  } catch (error) {
    if (error instanceof ApiError && error.code === "UNAUTHENTICATED") return goToLogin("checkin.html");
    const text = error instanceof ApiError
      ? ({ REQUEST_PENDING: "You already asked. The organizer has not answered yet.", ALREADY_ASSIGNED: "You already work this event.", EVENT_STARTED: "That event has already started.", NOT_FOUND: "That event is not available.", NETWORK: error.message }[error.code] ?? "Something went wrong. Please try again.")
      : "Something went wrong. Please try again.";
    toast(text, "bad");
  }
  await Promise.all([loadWork(), loadAssigned()]); // an answer may have changed what is assigned
}

async function loadAssigned() {
  const { events } = await listStaffEvents();
  $("no-events").hidden = events.length > 0;
  $("door-tools").hidden = events.length === 0;
  const keep = $("door-event").value;
  clear($("door-event"), events.map((event) => el("option", { value: event.id, text: `${event.title} - ${formatDate(event.startsAt)}` })));
  if (events.some((event) => event.id === keep)) $("door-event").value = keep;
}

async function init() {
  renderNav();
  const user = getUser();
  if (!user) return goToLogin("checkin.html");
  if (user.role !== "staff") { $("not-staff").hidden = false; return; }
  $("door-content").hidden = false;
  try {
    $("my-email").textContent = user.email;
    await loadAssigned();
    loadWork();
  } catch (error) {
    if (error instanceof ApiError && error.code === "UNAUTHENTICATED") return goToLogin("checkin.html");
    $("door-error").textContent = error.code === "NETWORK" ? error.message : "We could not load your events. Please try again.";
    return;
  }
  $("door-event").addEventListener("change", () => { admitted = 0; $("door-count").textContent = "0"; showResult("idle", "Ready to scan", "Waiting for a ticket"); });
  $("door-form").addEventListener("submit", (event) => { event.preventDefault(); lastCode = ""; submitCode($("door-code").value); });
  if ("BarcodeDetector" in globalThis && navigator.mediaDevices?.getUserMedia) {
    $("camera-button").hidden = false;
    $("camera-button").addEventListener("click", () => (stream ? stopCamera() : startCamera()));
  }
  $("door-code").focus();
}
init();
