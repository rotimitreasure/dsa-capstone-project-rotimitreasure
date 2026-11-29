// ALL talking to the server lives in THIS file. Pages never call fetch.
//
// Build 6 used fake data here. Now every function calls the real API
// (see docs/api-examples.md) and gives back the same answers the server sends:
//   listEvents(criteria) -> { events }     getEvent(id) -> { event }
//   createBooking(...)   -> { booking }    pay(ref, token) -> { booking }
//   signup / login       -> { user, token }
// When the server refuses, we throw an ApiError with .status and .code, taken
// from the error body { "error": { "code": "SOLD_OUT", "message": "..." } }.
//
// If we have a token (a login), it is sent as:  Authorization: Bearer <token>

import { getToken, clearSession } from "./session.js";

export class ApiError extends Error {
  constructor(status, code, message, details = null) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.details = details; // a few errors carry one fact, like when a ticket was first scanned
  }
}

// "Pretend card company": turns a card number into a token. A real company's
// own script does this, so the card number never reaches OUR server.
// Only two test cards are refused; everything else works.
export function tokenizeCard(cardNumber) {
  const digits = String(cardNumber).replace(/[\s-]/g, "");
  return digits === "4000000000000002" || digits === "4000000000009995" ? "tok_declined" : "tok_success";
}

const part = (value) => encodeURIComponent(value); // ids go into the address safely

export function createApi({
  baseUrl = "",
  getToken: tokenOf = getToken,
  onUnauthenticated = clearSession, // the server says our login is no good: forget it
  fetchFn = (...args) => fetch(...args),
} = {}) {
  async function request(method, path, { query, body } = {}) {
    let url = baseUrl + path;
    if (query) {
      const params = new URLSearchParams();
      for (const [key, value] of Object.entries(query)) {
        if (value !== undefined && value !== null && value !== "") params.set(key, String(value));
      }
      if (params.size > 0) url += `?${params}`;
    }

    const headers = { Accept: "application/json" };
    const token = tokenOf();
    if (token) headers.Authorization = `Bearer ${token}`;
    const init = { method, headers };
    if (body !== undefined) {
      headers["Content-Type"] = "application/json";
      init.body = JSON.stringify(body);
    }

    let response;
    try {
      response = await fetchFn(url, init);
    } catch {
      throw new ApiError(0, "NETWORK", "We could not reach the server. Check your connection and try again.");
    }

    let json = null;
    try { json = await response.json(); } catch { /* an answer that is not JSON */ }
    if (!response.ok) {
      const code = json?.error?.code ?? "UNKNOWN";
      if (response.status === 401 && code === "UNAUTHENTICATED") onUnauthenticated();
      throw new ApiError(response.status, code, json?.error?.message ?? "Something went wrong", json?.error?.details ?? null);
    }
    return json;
  }

  return {
    // accounts
    signup: (input) => request("POST", "/api/auth/signup", { body: input }),
    login: (input) => request("POST", "/api/auth/login", { body: input }),
    me: () => request("GET", "/api/auth/me"),
    // events: everyone
    listEvents: (criteria = {}) => request("GET", "/api/events", { query: criteria }),
    getEvent: (id) => request("GET", `/api/events/${part(id)}`),
    // events: organizers
    listMyEvents: () => request("GET", "/api/organizer/events"),
    createEvent: (fields) => request("POST", "/api/events", { body: fields }),
    addTier: (eventId, fields) => request("POST", `/api/events/${part(eventId)}/tiers`, { body: fields }),
    publishEvent: (eventId) => request("POST", `/api/events/${part(eventId)}/publish`),
    unpublishEvent: (eventId) => request("POST", `/api/events/${part(eventId)}/unpublish`),
    // bookings: the logged-in person's own
    createBooking: (input) => request("POST", "/api/bookings", { body: input }),
    listMyBookings: () => request("GET", "/api/bookings"),
    getBooking: (reference) => request("GET", `/api/bookings/${part(reference)}`),
    pay: (reference, paymentToken) => request("POST", `/api/bookings/${part(reference)}/pay`, { body: { paymentToken } }),
    cancelBooking: (reference) => request("POST", `/api/bookings/${part(reference)}/cancel`),
    refundPreview: (reference) => request("GET", `/api/bookings/${part(reference)}/refund-preview`),
    // the waitlist
    listMyWaitlist: () => request("GET", "/api/waitlist"),
    joinWaitlist: (tierId) => request("POST", "/api/waitlist", { body: { tierId } }),
    acceptOffer: (entryId) => request("POST", `/api/waitlist/${part(entryId)}/accept`),
    leaveWaitlist: (entryId) => request("POST", `/api/waitlist/${part(entryId)}/leave`),
    // organizers: the picture of an event (already resized; see image.js)
    setEventImage: (eventId, { contentType, data }) => request("PUT", `/api/events/${part(eventId)}/image`, { body: { contentType, data } }),
    removeEventImage: (eventId) => request("DELETE", `/api/events/${part(eventId)}/image`),
    // organizers: bookings of their own events, and door staff
    listEventBookings: (eventId) => request("GET", `/api/organizer/events/${part(eventId)}/bookings`),
    listEventStaff: (eventId) => request("GET", `/api/events/${part(eventId)}/staff`),
    assignStaff: (eventId, email) => request("POST", `/api/events/${part(eventId)}/staff`, { body: { email } }),
    // staff ask to work an event; the organizer answers
    listMyStaffRequests: () => request("GET", "/api/staff/requests"),
    requestToWork: (eventId) => request("POST", "/api/staff/requests", { body: { eventId } }),
    withdrawStaffRequest: (id) => request("POST", `/api/staff/requests/${part(id)}/withdraw`),
    listStaffRequests: (eventId) => request("GET", `/api/events/${part(eventId)}/staff-requests`),
    answerStaffRequest: (eventId, id, decision) => request("POST", `/api/events/${part(eventId)}/staff-requests/${part(id)}/${decision === "approve" ? "approve" : "decline"}`),
    // staff: the door
    listStaffEvents: () => request("GET", "/api/staff/events"),
    checkIn: (eventId, code) => request("POST", "/api/checkin", { body: { eventId, code } }),
  };
}

// The one shared copy the pages use.
const api = createApi();
export const {
  signup, login, me, listEvents, getEvent, listMyEvents, createEvent, addTier, publishEvent, unpublishEvent,
  createBooking, listMyBookings, getBooking, pay, cancelBooking, refundPreview,
  listMyWaitlist, joinWaitlist, acceptOffer, leaveWaitlist,
  setEventImage, removeEventImage, listMyStaffRequests, requestToWork, withdrawStaffRequest, listStaffRequests, answerStaffRequest, listEventBookings, listEventStaff, assignStaff, listStaffEvents, checkIn,
} = api;
