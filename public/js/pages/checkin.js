// The door: staff scan a ticket's QR code (or type the code) and see ADMIT or REJECT in big letters.
import { listStaffEvents, checkIn, ApiError } from "../api.js";
import { el, clear } from "../ui.js";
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

async function init() {
  renderNav();
  const user = getUser();
  if (!user) return goToLogin("checkin.html");
  if (user.role !== "staff") { $("not-staff").hidden = false; return; }
  $("door-content").hidden = false;
  try {
    const { events } = await listStaffEvents();
    $("no-events").hidden = events.length > 0;
    $("door-tools").hidden = events.length === 0;
    clear($("door-event"), events.map((event) => el("option", { value: event.id, text: `${event.title} - ${formatDate(event.startsAt)}` })));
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
