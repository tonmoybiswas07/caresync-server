import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { describe, it } from "node:test";
import express, { type Express } from "express";
import { ObjectId } from "mongodb";
import { loadEnv } from "../config/env.js";
import { authorize, createAuthenticate } from "../middleware/auth.js";
import { errorHandler } from "../middleware/error-handler.js";
import { notFoundHandler } from "../middleware/not-found-handler.js";
import { createRateLimiter } from "../middleware/rate-limit.js";
import { createAuthRouter } from "../modules/auth/auth.routes.js";
import {
  parseDurationToSeconds,
  signAccessToken,
  verifyAccessToken,
} from "../security/jwt.js";
import { hashPassword, verifyPassword } from "../security/password.js";
import { sendSuccess } from "../utils/api-response.js";
import {
  createFakeDatabase,
  getCollectionDocs,
  type SeedDocument,
} from "./test-helpers.js";

// Generated per test run — never hardcoded in source.
const TEST_JWT_SECRET = randomBytes(32).toString("hex");
const TEST_STRONG_PASSWORD = ["Test", "Pass", "123", "!"].join("");

function createAuthTestApp(options: {
  initialUsers?: SeedDocument[];
  nowSeconds?: () => number;
  registerMax?: number;
  loginMax?: number;
} = {}) {
  const collections = new Map<string, SeedDocument[]>([
    ["users", options.initialUsers ? options.initialUsers.map((u) => ({ ...u })) : []],
  ]);
  const db = createFakeDatabase(collections, [{ collection: "users", fields: ["email"] }]);
  const nowSeconds = options.nowSeconds ?? (() => Math.floor(Date.now() / 1000));

  const authenticate = createAuthenticate({
    database: db,
    jwtSecret: TEST_JWT_SECRET,
    nowSeconds,
  });

  const app = express();
  app.use(express.json());
  app.use(
    "/api/v1/auth",
    createAuthRouter({
      database: db,
      jwtSecret: TEST_JWT_SECRET,
      jwtExpiresIn: "15m",
      jwtExpiresInSeconds: 900,
      nowSeconds: nowSeconds(),
      authenticateMiddleware: authenticate,
      registerRateLimiter: createRateLimiter({
        windowMs: 60_000,
        maxRequests: options.registerMax ?? 100,
      }),
      loginRateLimiter: createRateLimiter({
        windowMs: 60_000,
        maxRequests: options.loginMax ?? 100,
      }),
    }),
  );

  app.get("/api/v1/protected/admin", authenticate, authorize("admin"), (_req, res) => {
    sendSuccess(res, { data: { scope: "admin" } });
  });
  app.get(
    "/api/v1/protected/operator",
    authenticate,
    authorize("operator", "admin"),
    (_req, res) => {
      sendSuccess(res, { data: { scope: "operator" } });
    },
  );
  app.get("/api/v1/protected/patient", authenticate, authorize("patient"), (_req, res) => {
    sendSuccess(res, { data: { scope: "patient" } });
  });
  // Unauthenticated route intentionally missing `authenticate` to verify authorize() returns 401.
  app.get("/api/v1/protected/no-auth", authorize("admin"), (_req, res) => {
    sendSuccess(res, { data: { ok: true } });
  });

  app.use(notFoundHandler);
  app.use(errorHandler);

  return { app, collections, db };
}

async function withServer(
  app: Express,
  run: (baseUrl: string) => Promise<void>,
): Promise<void> {
  const server: Server = await new Promise((resolve) => {
    const instance = app.listen(0, "127.0.0.1", () => resolve(instance));
  });
  try {
    const address = server.address() as AddressInfo;
    await run(`http://127.0.0.1:${address.port}`);
  } finally {
    await new Promise<void>((resolve, reject) => {
      server.closeIdleConnections();
      server.close((error) => (error ? reject(error) : resolve()));
    });
  }
}

async function seedUser(
  role: "admin" | "operator" | "patient",
  status: "active" | "inactive" | "suspended" = "active",
  email = `${role}@example.com`,
): Promise<SeedDocument> {
  const now = new Date();
  return {
    _id: new ObjectId(),
    name: `Test ${role}`,
    email,
    passwordHash: await hashPassword(TEST_STRONG_PASSWORD),
    role,
    status,
    profileImage: null,
    createdAt: now,
    updatedAt: now,
  };
}

describe("Password hashing and verification", () => {
  it("hashes with random salts, verifies correctly, and rejects wrong or malformed hashes", async () => {
    const hash1 = await hashPassword(TEST_STRONG_PASSWORD);
    const hash2 = await hashPassword(TEST_STRONG_PASSWORD);

    assert.notEqual(hash1, TEST_STRONG_PASSWORD);
    assert.notEqual(hash1, hash2);
    assert.ok(hash1.length <= 255);
    assert.equal(await verifyPassword(TEST_STRONG_PASSWORD, hash1), true);
    assert.equal(await verifyPassword("WrongPass123!", hash1), false);
    assert.equal(await verifyPassword(TEST_STRONG_PASSWORD, "not-a-valid-hash"), false);
    assert.equal(await verifyPassword(TEST_STRONG_PASSWORD, "scrypt$1024$8$1$zz$zz"), false);
  });
});

describe("JWT signing, verification, and env validation", () => {
  it("signs valid HS256 tokens and rejects invalid, tampered, expired, malformed, and alg=none tokens", () => {
    const userId = new ObjectId().toHexString();
    const now = 1_700_000_000;
    const token = signAccessToken(
      { userId, role: "patient" },
      { secret: TEST_JWT_SECRET, expiresInSeconds: 900, nowSeconds: now },
    );

    const payload = verifyAccessToken(token, { secret: TEST_JWT_SECRET, nowSeconds: now + 10 });
    assert.equal(payload.sub, userId);
    assert.equal(payload.role, "patient");
    assert.equal(payload.exp - payload.iat, 900);

    // Wrong secret
    assert.throws(
      () => verifyAccessToken(token, { secret: randomBytes(32).toString("hex"), nowSeconds: now }),
      /Invalid or expired/,
    );

    // Expired token
    assert.throws(
      () => verifyAccessToken(token, { secret: TEST_JWT_SECRET, nowSeconds: now + 901 }),
      /expired/,
    );

    // Tampered payload
    const [h, , s] = token.split(".");
    const forgedPayload = Buffer.from(
      JSON.stringify({ sub: userId, role: "admin", iss: "caresync-api", iat: now, exp: now + 900 }),
    ).toString("base64url");
    assert.throws(
      () => verifyAccessToken(`${h}.${forgedPayload}.${s}`, { secret: TEST_JWT_SECRET, nowSeconds: now }),
      /Invalid or expired/,
    );

    // alg: none attack
    const noneHeader = Buffer.from(JSON.stringify({ alg: "none", typ: "JWT" })).toString("base64url");
    assert.throws(
      () => verifyAccessToken(`${noneHeader}.${forgedPayload}.sig`, { secret: TEST_JWT_SECRET, nowSeconds: now }),
      /Invalid or expired/,
    );

    // Malformed / empty
    assert.throws(() => verifyAccessToken("", { secret: TEST_JWT_SECRET, nowSeconds: now }));
    assert.throws(() => verifyAccessToken("only.two", { secret: TEST_JWT_SECRET, nowSeconds: now }));
    assert.throws(() => verifyAccessToken("a.b.c.d", { secret: TEST_JWT_SECRET, nowSeconds: now }));

    // Duration parsing
    assert.equal(parseDurationToSeconds("15m"), 900);
    assert.equal(parseDurationToSeconds("2h"), 7200);
    assert.throws(() => parseDurationToSeconds("0m"));
    assert.throws(() => parseDurationToSeconds("99d"));
    assert.throws(() => parseDurationToSeconds("forever"));
  });

  it("validates JWT environment variables in loadEnv()", () => {
    const base: NodeJS.ProcessEnv = {
      MONGODB_URI: "mongodb://127.0.0.1:27017/caresync_test",
      CORS_ORIGIN: "http://localhost:3000",
      JWT_ACCESS_SECRET: TEST_JWT_SECRET,
    };

    const parsed = loadEnv(base);
    assert.equal(parsed.jwtAccessExpiresIn, "15m");
    assert.equal(parsed.jwtAccessExpiresInSeconds, 900);

    assert.throws(
      () => loadEnv({ ...base, JWT_ACCESS_SECRET: undefined }),
      /JWT_ACCESS_SECRET/,
    );
    assert.throws(
      () => loadEnv({ ...base, JWT_ACCESS_SECRET: "short-secret" }),
      /JWT_ACCESS_SECRET/,
    );
    assert.throws(
      () => loadEnv({ ...base, JWT_ACCESS_EXPIRES_IN: "invalid" }),
      /JWT_ACCESS_EXPIRES_IN/,
    );
  });
});

describe("Registration endpoint", () => {
  it("registers a normalized patient user, hashes password, and excludes passwordHash", async () => {
    const { app, collections } = createAuthTestApp();

    await withServer(app, async (baseUrl) => {
      const response = await fetch(`${baseUrl}/api/v1/auth/register`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: "  Alice Patient  ",
          email: "  Alice@Example.COM ",
          password: TEST_STRONG_PASSWORD,
        }),
      });
      assert.equal(response.status, 201);
      const body = (await response.json()) as {
        success: boolean;
        data: { user: Record<string, unknown> };
      };
      assert.equal(body.success, true);
      assert.equal(body.data.user.name, "Alice Patient");
      assert.equal(body.data.user.email, "alice@example.com");
      assert.equal(body.data.user.role, "patient");
      assert.equal(body.data.user.status, "active");
      assert.equal("passwordHash" in body.data.user, false);
      assert.equal("password" in body.data.user, false);

      const stored = getCollectionDocs(collections, "users")[0];
      assert.ok(stored);
      assert.notEqual(stored.passwordHash, TEST_STRONG_PASSWORD);
      assert.equal(await verifyPassword(TEST_STRONG_PASSWORD, String(stored.passwordHash)), true);
    });
  });

  it("rejects missing fields, invalid email, weak password, duplicate email, and role escalation", async () => {
    const existing = await seedUser("patient", "active", "dup@example.com");
    const { app } = createAuthTestApp({ initialUsers: [existing] });

    await withServer(app, async (baseUrl) => {
      const post = (payload: unknown) =>
        fetch(`${baseUrl}/api/v1/auth/register`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });

      assert.equal((await post({})).status, 400);
      assert.equal(
        (await post({ name: "Bob", email: "bad-email", password: TEST_STRONG_PASSWORD })).status,
        400,
      );
      assert.equal(
        (await post({ name: "Bob", email: "bob@example.com", password: "weak" })).status,
        400,
      );
      assert.equal(
        (await post({ name: "Dup", email: "DUP@example.com", password: TEST_STRONG_PASSWORD })).status,
        409,
      );

      for (const role of ["admin", "operator"]) {
        const res = await post({
          name: "Attacker",
          email: `${role}-try@example.com`,
          password: TEST_STRONG_PASSWORD,
          role,
        });
        assert.equal(res.status, 400);
        const body = (await res.json()) as { errors: Array<{ code?: string }> };
        assert.ok(body.errors.some((e) => e.code === "ROLE_NOT_ALLOWED"));
      }
    });
  });
});

describe("Login, /me, logout, and rate limiting", () => {
  it("handles valid login, wrong password, unknown account, blocked account, and missing creds", async () => {
    const active = await seedUser("patient", "active", "active@example.com");
    const suspended = await seedUser("patient", "suspended", "blocked@example.com");
    const { app } = createAuthTestApp({ initialUsers: [active, suspended] });

    await withServer(app, async (baseUrl) => {
      const post = (payload: unknown) =>
        fetch(`${baseUrl}/api/v1/auth/login`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });

      assert.equal((await post({})).status, 400);

      const unknownRes = await post({
        email: "nobody@example.com",
        password: TEST_STRONG_PASSWORD,
      });
      assert.equal(unknownRes.status, 401);
      const unknownBody = (await unknownRes.json()) as { message: string };

      const wrongPassRes = await post({
        email: "active@example.com",
        password: "WrongPassword123!",
      });
      assert.equal(wrongPassRes.status, 401);
      const wrongPassBody = (await wrongPassRes.json()) as { message: string };
      // Same generic error prevents email enumeration.
      assert.equal(unknownBody.message, wrongPassBody.message);

      const blockedRes = await post({
        email: "blocked@example.com",
        password: TEST_STRONG_PASSWORD,
      });
      assert.equal(blockedRes.status, 403);

      const okRes = await post({
        email: "ACTIVE@example.com",
        password: TEST_STRONG_PASSWORD,
      });
      assert.equal(okRes.status, 200);
      const okBody = (await okRes.json()) as {
        success: boolean;
        data: { accessToken: string; tokenType: string; user: Record<string, unknown> };
      };
      assert.equal(okBody.success, true);
      assert.equal(okBody.data.tokenType, "Bearer");
      assert.equal(typeof okBody.data.accessToken, "string");
      assert.equal("passwordHash" in okBody.data.user, false);

      // /me returns safe user without passwordHash
      const meRes = await fetch(`${baseUrl}/api/v1/auth/me`, {
        headers: { Authorization: `Bearer ${okBody.data.accessToken}` },
      });
      assert.equal(meRes.status, 200);
      const meBody = (await meRes.json()) as {
        data: { user: Record<string, unknown> };
      };
      assert.equal(meBody.data.user.email, "active@example.com");
      assert.equal(meBody.data.user.role, "patient");
      assert.equal("passwordHash" in meBody.data.user, false);

      // Logout responds honestly for stateless JWT
      const logoutRes = await fetch(`${baseUrl}/api/v1/auth/logout`, {
        method: "POST",
        headers: { Authorization: `Bearer ${okBody.data.accessToken}` },
      });
      assert.equal(logoutRes.status, 200);
      const logoutBody = (await logoutRes.json()) as { data: { revoked: boolean } };
      assert.equal(logoutBody.data.revoked, false);
    });
  });

  it("rate limits excessive auth attempts with 429 and Retry-After", async () => {
    const { app } = createAuthTestApp({ loginMax: 2 });

    await withServer(app, async (baseUrl) => {
      const attempt = () =>
        fetch(`${baseUrl}/api/v1/auth/login`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ email: "x@example.com", password: "wrong" }),
        });

      assert.equal((await attempt()).status, 401);
      assert.equal((await attempt()).status, 401);
      const limited = await attempt();
      assert.equal(limited.status, 429);
      assert.ok(limited.headers.get("retry-after"));
    });
  });
});

describe("Authentication and role-based authorization middleware", () => {
  it("enforces admin, operator, and patient permissions with 401/403 and rejects stale tokens", async () => {
    const admin = await seedUser("admin");
    const operator = await seedUser("operator");
    const patient = await seedUser("patient");
    const suspended = await seedUser("patient", "suspended", "suspended@example.com");
    const { app, collections } = createAuthTestApp({
      initialUsers: [admin, operator, patient, suspended],
    });

    const tokenFor = (u: SeedDocument) =>
      signAccessToken(
        { userId: u._id.toHexString(), role: u.role as "admin" | "operator" | "patient" },
        { secret: TEST_JWT_SECRET, expiresInSeconds: 900 },
      );

    const adminToken = tokenFor(admin);
    const operatorToken = tokenFor(operator);
    const patientToken = tokenFor(patient);
    const suspendedToken = tokenFor(suspended);

    await withServer(app, async (baseUrl) => {
      // Unauthenticated -> 401
      assert.equal((await fetch(`${baseUrl}/api/v1/auth/me`)).status, 401);
      assert.equal((await fetch(`${baseUrl}/api/v1/protected/no-auth`)).status, 401);
      assert.equal(
        (
          await fetch(`${baseUrl}/api/v1/auth/me`, {
            headers: { Authorization: "Basic abc" },
          })
        ).status,
        401,
      );
      assert.equal(
        (
          await fetch(`${baseUrl}/api/v1/auth/me`, {
            headers: { Authorization: "Bearer malformed.token" },
          })
        ).status,
        401,
      );

      // Suspended account with valid token -> 401
      assert.equal(
        (
          await fetch(`${baseUrl}/api/v1/auth/me`, {
            headers: { Authorization: `Bearer ${suspendedToken}` },
          })
        ).status,
        401,
      );

      // Admin access
      assert.equal(
        (
          await fetch(`${baseUrl}/api/v1/protected/admin`, {
            headers: { Authorization: `Bearer ${adminToken}` },
          })
        ).status,
        200,
      );
      // Operator is NOT implicitly an admin -> 403
      assert.equal(
        (
          await fetch(`${baseUrl}/api/v1/protected/admin`, {
            headers: { Authorization: `Bearer ${operatorToken}` },
          })
        ).status,
        403,
      );
      // Operator can access operator endpoint -> 200
      assert.equal(
        (
          await fetch(`${baseUrl}/api/v1/protected/operator`, {
            headers: { Authorization: `Bearer ${operatorToken}` },
          })
        ).status,
        200,
      );
      // Patient can access patient endpoint -> 200, blocked from operator/admin -> 403
      assert.equal(
        (
          await fetch(`${baseUrl}/api/v1/protected/patient`, {
            headers: { Authorization: `Bearer ${patientToken}` },
          })
        ).status,
        200,
      );
      assert.equal(
        (
          await fetch(`${baseUrl}/api/v1/protected/operator`, {
            headers: { Authorization: `Bearer ${patientToken}` },
          })
        ).status,
        403,
      );

      // Role change invalidates previously issued role-mismatched token -> 401
      const storedOperator = getCollectionDocs(collections, "users").find((u) =>
        u._id.equals(operator._id),
      );
      assert.ok(storedOperator);
      storedOperator.role = "patient";
      assert.equal(
        (
          await fetch(`${baseUrl}/api/v1/protected/operator`, {
            headers: { Authorization: `Bearer ${operatorToken}` },
          })
        ).status,
        401,
      );
    });
  });
});
