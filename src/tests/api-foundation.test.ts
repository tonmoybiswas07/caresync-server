import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { describe, it } from "node:test";
import express, { type Express, type Response } from "express";
import { createApp } from "../app.js";
import { createCorsOptions } from "../config/cors.js";
import { loadEnv } from "../config/env.js";
import { AppError } from "../errors/app-error.js";
import { errorHandler } from "../middleware/error-handler.js";
import { notFoundHandler } from "../middleware/not-found-handler.js";
import { PaymentValidationError } from "../modules/payment/payment.model.js";
import { DoctorProfileValidationError } from "../modules/doctor-profile/doctor-profile.model.js";
import { ApiError } from "../utils/api-error.js";
import { sendError, sendSuccess } from "../utils/api-response.js";
import { asyncHandler } from "../utils/async-handler.js";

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

function createMockResponse() {
  let statusCode = 200;
  let jsonBody: unknown = undefined;

  const response = {
    status(code: number) {
      statusCode = code;
      return response;
    },
    json(body: unknown) {
      jsonBody = body;
      return response;
    },
  };

  return {
    res: response as unknown as Response,
    getStatus: () => statusCode,
    getBody: () => jsonBody as Record<string, unknown>,
  };
}

describe("API response utilities", () => {
  it("formats standard success responses with defaults and custom metadata", () => {
    const defaultMock = createMockResponse();
    sendSuccess(defaultMock.res, { data: { id: "1" } });

    assert.equal(defaultMock.getStatus(), 200);
    assert.deepEqual(defaultMock.getBody(), {
      success: true,
      message: "Request successful",
      data: { id: "1" },
      meta: null,
    });

    const createdMock = createMockResponse();
    sendSuccess(createdMock.res, {
      statusCode: 201,
      message: "Created",
      data: { id: "2" },
      meta: { total: 10 },
    });

    assert.equal(createdMock.getStatus(), 201);
    assert.deepEqual(createdMock.getBody(), {
      success: true,
      message: "Created",
      data: { id: "2" },
      meta: { total: 10 },
    });
  });

  it("formats standard error responses with optional errors and stack", () => {
    const mock = createMockResponse();
    sendError(mock.res, {
      statusCode: 400,
      message: "Validation failed",
      errors: [{ field: "email", code: "INVALID_EMAIL", message: "Invalid email" }],
    });

    assert.equal(mock.getStatus(), 400);
    assert.deepEqual(mock.getBody(), {
      success: false,
      message: "Validation failed",
      errors: [{ field: "email", code: "INVALID_EMAIL", message: "Invalid email" }],
    });
    assert.equal("stack" in mock.getBody(), false);
  });
});

describe("ApiError and AppError", () => {
  it("provides status helpers and preserves AppError backward compatibility", () => {
    assert.equal(ApiError.badRequest().statusCode, 400);
    assert.equal(ApiError.unauthorized().statusCode, 401);
    assert.equal(ApiError.forbidden().statusCode, 403);
    assert.equal(ApiError.notFound().statusCode, 404);
    assert.equal(ApiError.conflict().statusCode, 409);
    assert.equal(ApiError.internal().statusCode, 500);

    const legacy = new AppError(422, "Unprocessable");
    assert.ok(legacy instanceof ApiError);
    assert.ok(legacy instanceof Error);
    assert.equal(legacy.name, "AppError");
    assert.equal(legacy.statusCode, 422);
    assert.deepEqual(legacy.errors, []);
  });
});

describe("Health endpoints and not-found handler", () => {
  it("serves GET /api/v1/health with safe status fields and standard envelope", async () => {
    const app = createApp({
      corsOptions: createCorsOptions(["http://localhost:3000"], false),
    });

    await withServer(app, async (baseUrl) => {
      const response = await fetch(`${baseUrl}/api/v1/health`);
      // No MongoDB connection is opened during unit tests, so degraded 503 is expected.
      assert.equal(response.status, 503);
      const body = (await response.json()) as {
        success: boolean;
        message: string;
        data: { status: string; service: string; database: string; timestamp: string };
        errors: Array<{ code: string; message: string }>;
      };

      assert.equal(body.success, false);
      assert.equal(body.message, "CareSync API is degraded");
      assert.equal(body.data.status, "degraded");
      assert.equal(body.data.service, "caresync-server");
      assert.equal(body.data.database, "disconnected");
      assert.ok(!Number.isNaN(Date.parse(body.data.timestamp)));
      assert.equal(body.errors[0]?.code, "DATABASE_DISCONNECTED");
      assert.equal("stack" in body, false);
      assert.equal(response.headers.get("x-powered-by"), null);
    });
  });

  it("preserves legacy GET /api/health contract", async () => {
    const app = createApp({
      corsOptions: createCorsOptions(["http://localhost:3000"], false),
    });

    await withServer(app, async (baseUrl) => {
      const response = await fetch(`${baseUrl}/api/health`);
      assert.equal(response.status, 503);
      const body = (await response.json()) as Record<string, unknown>;
      assert.equal(body.status, "degraded");
      assert.equal(body.service, "caresync-server");
      assert.equal(body.database, "disconnected");
      assert.equal(typeof body.timestamp, "string");
    });
  });

  it("returns standardized 404 for unknown routes", async () => {
    const app = createApp({
      corsOptions: createCorsOptions(["http://localhost:3000"], false),
    });

    await withServer(app, async (baseUrl) => {
      const response = await fetch(`${baseUrl}/api/v1/does-not-exist`);
      assert.equal(response.status, 404);
      const body = (await response.json()) as {
        success: boolean;
        message: string;
        errors: unknown[];
      };

      assert.equal(body.success, false);
      assert.match(body.message, /Route not found: GET \/api\/v1\/does-not-exist/);
      assert.deepEqual(body.errors, []);
    });
  });
});

describe("Global error handler", () => {
  function createErrorTestApp(): Express {
    const app = express();
    app.use(express.json());

    app.get(
      "/validation",
      asyncHandler(async () => {
        throw new PaymentValidationError("INVALID_AMOUNT", "amount", "amount must be positive.");
      }),
    );
    app.get(
      "/already-exists",
      asyncHandler(async () => {
        throw new DoctorProfileValidationError(
          "DOCTOR_PROFILE_ALREADY_EXISTS",
          "Profile already exists.",
        );
      }),
    );
    app.get(
      "/invalid-oid",
      asyncHandler(async () => {
        const error = new Error("input must be a 24 character hex string");
        error.name = "BSONError";
        throw error;
      }),
    );
    app.get(
      "/duplicate-key",
      asyncHandler(async () => {
        const error = new Error("E11000 duplicate key secret_value") as Error & { code: number };
        error.code = 11000;
        throw error;
      }),
    );
    app.get(
      "/schema-error",
      asyncHandler(async () => {
        const error = new Error("Document failed validation") as Error & { code: number };
        error.code = 121;
        throw error;
      }),
    );
    app.get(
      "/unauthorized",
      asyncHandler(async () => {
        throw ApiError.unauthorized();
      }),
    );
    app.get(
      "/unexpected",
      asyncHandler(async () => {
        throw new Error("Sensitive internal failure detail");
      }),
    );
    app.post("/echo", (request, response) => {
      sendSuccess(response, { data: request.body });
    });

    app.use(notFoundHandler);
    app.use(errorHandler);
    return app;
  }

  it("maps validation, conflict, BSON, duplicate key, schema, auth, JSON, and 500 errors", async () => {
    const app = createErrorTestApp();

    await withServer(app, async (baseUrl) => {
      const valRes = await fetch(`${baseUrl}/validation`);
      assert.equal(valRes.status, 400);
      const valBody = (await valRes.json()) as {
        success: boolean;
        errors: Array<{ field?: string; code?: string }>;
      };
      assert.equal(valBody.success, false);
      assert.equal(valBody.errors[0]?.field, "amount");
      assert.equal(valBody.errors[0]?.code, "INVALID_AMOUNT");

      const existsRes = await fetch(`${baseUrl}/already-exists`);
      assert.equal(existsRes.status, 409);

      const oidRes = await fetch(`${baseUrl}/invalid-oid`);
      assert.equal(oidRes.status, 400);
      const oidBody = (await oidRes.json()) as { errors: Array<{ code?: string }> };
      assert.equal(oidBody.errors[0]?.code, "INVALID_OBJECT_ID");

      const dupRes = await fetch(`${baseUrl}/duplicate-key`);
      assert.equal(dupRes.status, 409);
      const dupBody = (await dupRes.json()) as {
        message: string;
        errors: Array<{ code?: string }>;
      };
      assert.equal(dupBody.errors[0]?.code, "DUPLICATE_KEY");
      assert.equal(dupBody.message.includes("secret_value"), false);

      const schemaRes = await fetch(`${baseUrl}/schema-error`);
      assert.equal(schemaRes.status, 400);
      const schemaBody = (await schemaRes.json()) as { errors: Array<{ code?: string }> };
      assert.equal(schemaBody.errors[0]?.code, "VALIDATION_ERROR");

      const authRes = await fetch(`${baseUrl}/unauthorized`);
      assert.equal(authRes.status, 401);

      const jsonRes = await fetch(`${baseUrl}/echo`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{bad-json",
      });
      assert.equal(jsonRes.status, 400);
      const jsonBody = (await jsonRes.json()) as { errors: Array<{ code?: string }> };
      assert.equal(jsonBody.errors[0]?.code, "INVALID_JSON");

      const originalErrorLog = console.error;
      console.error = () => undefined;
      try {
        const errRes = await fetch(`${baseUrl}/unexpected`);
        assert.equal(errRes.status, 500);
        const errBody = (await errRes.json()) as { message: string; errors: unknown[] };
        assert.equal(errBody.message, "Internal server error");
        assert.equal(errBody.message.includes("Sensitive internal"), false);
        assert.deepEqual(errBody.errors, []);
      } finally {
        console.error = originalErrorLog;
      }
    });
  });
});

describe("Environment validation", () => {
  const testJwtSecret = randomBytes(32).toString("hex");
  const baseEnv: NodeJS.ProcessEnv = {
    MONGODB_URI: "mongodb://127.0.0.1:27017/caresync_test",
    CORS_ORIGIN: "http://localhost:3000/, https://caresync.vercel.app/",
    JWT_ACCESS_SECRET: testJwtSecret,
  };

  it("loads defaults, normalizes trailing slashes, and parses booleans", () => {
    const parsed = loadEnv(baseEnv);
    assert.equal(parsed.nodeEnv, "development");
    assert.equal(parsed.isProduction, false);
    assert.equal(parsed.port, 5001);
    assert.equal(parsed.mongoDbName, "caresync");
    assert.deepEqual(parsed.corsOrigins, [
      "http://localhost:3000",
      "https://caresync.vercel.app",
    ]);
    assert.equal(parsed.corsCredentials, false);

    const prod = loadEnv({
      ...baseEnv,
      NODE_ENV: "production",
      PORT: "8080",
      CORS_CREDENTIALS: "true",
    });
    assert.equal(prod.isProduction, true);
    assert.equal(prod.port, 8080);
    assert.equal(prod.corsCredentials, true);
  });

  it("rejects missing required variables, invalid values, and wildcard with credentials", () => {
    assert.throws(
      () => loadEnv({ CORS_ORIGIN: "http://localhost:3000", JWT_ACCESS_SECRET: testJwtSecret }),
      /MONGODB_URI/,
    );
    assert.throws(() => loadEnv({ MONGODB_URI: "mongodb://127.0.0.1:27017" }), /CORS_ORIGIN/);
    assert.throws(() => loadEnv({ ...baseEnv, NODE_ENV: "staging" }), /NODE_ENV/);
    assert.throws(() => loadEnv({ ...baseEnv, PORT: "99999" }), /PORT/);
    assert.throws(() => loadEnv({ ...baseEnv, CORS_CREDENTIALS: "yes" }), /CORS_CREDENTIALS/);
    assert.throws(
      () =>
        loadEnv({
          ...baseEnv,
          CORS_ORIGIN: "*",
          CORS_CREDENTIALS: "true",
        }),
      /wildcard/,
    );
  });
});

describe("CORS behavior", () => {
  it("allows configured origins, handles preflight, and blocks disallowed origins", async () => {
    const app = createApp({
      corsOptions: createCorsOptions(
        ["http://localhost:3000", "https://caresync.vercel.app"],
        true,
      ),
    });

    await withServer(app, async (baseUrl) => {
      const allowedRes = await fetch(`${baseUrl}/api/v1/health`, {
        headers: { Origin: "https://caresync.vercel.app" },
      });
      assert.equal(
        allowedRes.headers.get("access-control-allow-origin"),
        "https://caresync.vercel.app",
      );
      assert.equal(allowedRes.headers.get("access-control-allow-credentials"), "true");

      const preflightRes = await fetch(`${baseUrl}/api/v1/health`, {
        method: "OPTIONS",
        headers: {
          Origin: "http://localhost:3000",
          "Access-Control-Request-Method": "POST",
          "Access-Control-Request-Headers": "Content-Type,Authorization",
        },
      });
      assert.equal(preflightRes.status, 204);
      assert.equal(
        preflightRes.headers.get("access-control-allow-origin"),
        "http://localhost:3000",
      );

      const blockedRes = await fetch(`${baseUrl}/api/v1/health`, {
        headers: { Origin: "https://evil.example.com" },
      });
      assert.equal(blockedRes.status, 403);
      const blockedBody = (await blockedRes.json()) as { success: boolean; message: string };
      assert.equal(blockedBody.success, false);
      assert.equal(blockedBody.message, "Origin is not allowed by CORS");
    });

    assert.throws(() => createCorsOptions(["*"], true), /wildcard/);
  });
});
