// POST /api/auth/signup, POST /api/auth/login, GET /api/auth/me
// Only reads the request, calls ONE service method, and wraps the answer.

function registerAuthRoutes(router, { authService, guards, limiter }) {
  // At most a few attempts a minute from one address: guessing passwords gets slow.
  router.post("/api/auth/signup", async ({ body, ip }) => {
    limiter?.signup.hit(`signup:${ip}`);
    return { status: 201, body: await authService.signup(body) };
  });

  router.post("/api/auth/login", async ({ body, ip }) => {
    limiter?.login.hit(`login:${ip}`);
    return { status: 200, body: await authService.login(body) };
  });

  router.get("/api/auth/me", async ({ headers }) => ({
    status: 200,
    body: await authService.getUser(guards.authenticate(headers).id),
  }));
}

module.exports = { registerAuthRoutes };
