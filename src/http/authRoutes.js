// POST /api/auth/signup, POST /api/auth/login, GET /api/auth/me
// Only reads the request, calls ONE service method, and wraps the answer.

function registerAuthRoutes(router, { authService, guards }) {
  router.post("/api/auth/signup", async ({ body }) => ({
    status: 201,
    body: await authService.signup(body),
  }));

  router.post("/api/auth/login", async ({ body }) => ({
    status: 200,
    body: await authService.login(body),
  }));

  router.get("/api/auth/me", async ({ headers }) => ({
    status: 200,
    body: await authService.getUser(guards.authenticate(headers).id),
  }));
}

module.exports = { registerAuthRoutes };
