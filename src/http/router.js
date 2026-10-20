// A tiny router: method + path, with :params.
//   router.get("/api/events/:id", handler)
// It only MATCHES. It does not run anything, and it knows no business rules.

const { DomainError } = require("../errors");

const METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE"];

// "/a//b/" and "/a/b" are the same path.
function splitPath(path) {
  return path.split("/").filter(Boolean);
}

class Router {
  constructor() {
    this.routes = [];
  }

  add(method, pattern, handler) {
    const upper = String(method).toUpperCase();
    if (!METHODS.includes(upper)) throw new Error(`Unsupported method: ${method}`);
    if (typeof pattern !== "string" || !pattern.startsWith("/")) {
      throw new Error("A route pattern must start with /");
    }
    if (typeof handler !== "function") throw new Error("A route needs a handler function");
    const parts = splitPath(pattern).map((segment) =>
      segment.startsWith(":") ? { param: segment.slice(1) } : { literal: segment }
    );
    const clash = this.routes.some(
      (route) => route.method === upper && JSON.stringify(route.parts) === JSON.stringify(parts)
    );
    if (clash) throw new Error(`Route already exists: ${upper} ${pattern}`);
    this.routes.push({ method: upper, pattern, parts, handler });
    return this;
  }

  get(pattern, handler) { return this.add("GET", pattern, handler); }
  post(pattern, handler) { return this.add("POST", pattern, handler); }
  put(pattern, handler) { return this.add("PUT", pattern, handler); }
  patch(pattern, handler) { return this.add("PATCH", pattern, handler); }
  delete(pattern, handler) { return this.add("DELETE", pattern, handler); }

  // Returns { handler, params, pattern } or null.
  match(method, pathname) {
    const segments = splitPath(pathname);
    for (const route of this.routes) {
      if (route.method !== String(method).toUpperCase()) continue;
      const params = matchParts(route.parts, segments);
      if (params) return { handler: route.handler, params, pattern: route.pattern };
    }
    return null;
  }

  // Which methods exist for this path? Used to answer 405 instead of 404.
  allowedMethods(pathname) {
    const segments = splitPath(pathname);
    const methods = new Set();
    for (const route of this.routes) {
      if (matchParts(route.parts, segments)) methods.add(route.method);
    }
    return [...methods];
  }
}

function matchParts(parts, segments) {
  if (parts.length !== segments.length) return null;
  const params = {};
  for (let i = 0; i < parts.length; i += 1) {
    const part = parts[i];
    if (part.literal !== undefined) {
      if (part.literal !== segments[i]) return null;
    } else {
      try {
        params[part.param] = decodeURIComponent(segments[i]);
      } catch {
        throw new DomainError("VALIDATION"); // for example a lone "%"
      }
    }
  }
  return params;
}

function createRouter() {
  return new Router();
}

module.exports = { createRouter, Router };
