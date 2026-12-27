# CareSync Backend Architecture

This document describes the Express.js, TypeScript, and MongoDB API foundation implemented in `server/` as of Stage 03, Part 1. Authentication, authorization, booking workflows, and payment gateway integrations are intentionally not implemented yet.

## 1. Architecture Overview

- **Runtime:** Node.js (`>=20.9.0`), ESM (`"type": "module"`), TypeScript (`~6.0`).
- **Framework:** Express `v5.x`.
- **Database:** Native MongoDB Node.js driver (`mongodb` v8). Connection lifecycle lives in `server/src/config/database.ts`.
- **API Versioning:** Primary versioned router mounted at **`/api/v1`**.
  - Legacy `GET /api/health` remains mounted at `/api/health` to preserve backward compatibility with existing consumers (such as the homepage link in `client/src/app/page.tsx`).

## 2. Folder Structure

```text
server/
├── docs/
│   ├── backend-architecture.md   # API foundation and runtime architecture
│   └── database-design.md        # MongoDB schemas, indexes, security & tests
├── src/
│   ├── config/
│   │   ├── cors.ts               # Configurable CORS allow-list builder
│   │   ├── database.ts           # Singleton MongoDB connection lifecycle
│   │   └── env.ts                # Centralized env loading and validation
│   ├── errors/
│   │   └── app-error.ts          # Backward-compatible AppError alias (extends ApiError)
│   ├── middleware/
│   │   ├── error-handler.ts      # Global Express error normalization middleware
│   │   └── not-found-handler.ts  # 404 forwarding via ApiError.notFound()
│   ├── modules/
│   │   ├── health/               # GET /api/v1/health and legacy GET /api/health
│   │   ├── user/
│   │   ├── doctor-profile/
│   │   ├── department/
│   │   ├── clinic/
│   │   ├── slot/
│   │   ├── appointment/
│   │   ├── payment/
│   │   ├── prescription/
│   │   ├── review/
│   │   └── notification/
│   ├── routes/
│   │   └── index.ts              # Mounts apiV1Router (/api/v1) and legacy apiRouter (/api)
│   ├── security/
│   │   └── sensitive-content.ts  # Shared sensitive-content detector
│   ├── tests/
│   │   ├── api-foundation.test.ts
│   │   ├── model-validation.test.ts
│   │   ├── relationship-validation.test.ts
│   │   ├── security-hardening.test.ts
│   │   └── test-helpers.ts
│   ├── utils/
│   │   ├── api-error.ts          # ApiError class with HTTP status factory helpers
│   │   ├── api-response.ts       # sendSuccess() and sendError() response helpers
│   │   └── async-handler.ts      # Promise-rejection forwarding wrapper
│   ├── app.ts                    # Express app setup and middleware registration
│   └── server.ts                 # Database bootstrap, HTTP listen, graceful shutdown
├── .env.example
├── eslint.config.js
├── package.json
└── tsconfig.json
```

> Note: The existing `src/middleware/` (singular) naming convention is preserved.

## 3. Express Middleware Pipeline

In `server/src/app.ts` (`createApp(options?)`):

1. `app.disable("x-powered-by")`
2. `cors(options.corsOptions ?? defaultCorsOptions)`
3. `express.json({ limit: "1mb" })`
4. `express.urlencoded({ extended: true, limit: "1mb" })`
5. Versioned routes: `app.use("/api/v1", apiV1Router)`
6. Legacy compatibility routes: `app.use("/api", apiRouter)` (preserves `GET /api/health`)
7. `notFoundHandler` (forwards `ApiError.notFound`)
8. `errorHandler` (global normalized error responder)

## 4. Standard API Response Format

Implemented in `server/src/utils/api-response.ts`:

### Success (`sendSuccess`)

```json
{
  "success": true,
  "message": "Request successful",
  "data": {},
  "meta": null
}
```

### Error (`sendError`)

```json
{
  "success": false,
  "message": "Something went wrong",
  "errors": [
    {
      "field": "amount",
      "code": "INVALID_AMOUNT",
      "message": "amount must be a positive number."
    }
  ]
}
```

`stack` is appended **only** outside production (`NODE_ENV !== "production"`). In production, stack traces and internal error details are never exposed to clients.

## 5. Centralized Error Handling

- **`ApiError`** (`src/utils/api-error.ts`): Operational HTTP error carrying `statusCode` and `errors: ApiErrorDetail[]`, with helpers `badRequest`, `unauthorized`, `forbidden`, `notFound`, `conflict`, and `internal`.
- **`AppError`** (`src/errors/app-error.ts`): Backward-compatible subclass of `ApiError`.
- **`asyncHandler`** (`src/utils/async-handler.ts`): Explicitly forwards rejected promises to `next()`.
- **`errorHandler`** (`src/middleware/error-handler.ts`): Normalizes:

| Error source | HTTP Status | Error code |
| --- | --- | --- |
| `ApiError` / `AppError` | `error.statusCode` | `error.errors` |
| Model `*ValidationError` / `DoctorClinicError` | `400` (`409` if code ends with `_ALREADY_EXISTS`) | `error.code` (with `field` when present) |
| Invalid `ObjectId` (`BSONError`) | `400` | `INVALID_OBJECT_ID` |
| MongoDB duplicate key (`11000`) | `409` | `DUPLICATE_KEY` (generic message; raw keys hidden) |
| MongoDB document validation (`121`) | `400` | `VALIDATION_ERROR` |
| Body-parser malformed JSON / oversized payload | `4xx` | `INVALID_JSON` / `INVALID_REQUEST` |
| Unexpected internal error | `500` | `[]` (`"Internal server error"`) |

Server-side logging for `5xx` errors logs only the status code and error message summary, never request secrets or environment variables.

## 6. Environment Configuration

Managed and validated by `loadEnv()` in `server/src/config/env.ts` (never logs secret values):

| Variable | Required | Default | Validation / notes |
| --- | --- | --- | --- |
| `NODE_ENV` | No | `development` | Must be `development`, `test`, or `production` |
| `PORT` | No | `5001` | Integer between `1` and `65535` |
| `CORS_ORIGIN` | Yes | — | Comma-separated origins; trailing slashes are trimmed |
| `CORS_CREDENTIALS` | No | `false` | Must be `"true"` or `"false"`; wildcard `*` is rejected when `true` |
| `JWT_ACCESS_SECRET` | Yes | — | At least `32` characters; used for HS256 access tokens (see `docs/authentication.md`) |
| `JWT_ACCESS_EXPIRES_IN` | No | `15m` | Positive duration (`s`, `m`, `h`, `d`), max `30d` |
| `MONGODB_URI` | Yes | — | MongoDB Atlas / server connection string |
| `MONGODB_DB_NAME` | No | `caresync` | Target database name |

Copy `server/.env.example` to `server/.env` for local development. Never commit real `.env` files.

## 7. CORS Configuration

Implemented via `createCorsOptions(origins, credentials)` in `server/src/config/cors.ts`:

- Reads allowed origins from `CORS_ORIGIN` (supports multiple comma-separated local and deployed Vercel origins).
- Trailing slashes on configured and incoming origins are normalized.
- Requests without an `Origin` header (`curl`, server-to-server, same-origin) are permitted.
- Disallowed browser origins receive `403 Forbidden` via `ApiError.forbidden("Origin is not allowed by CORS")`.
- Wildcard `*` is explicitly rejected when `credentials` is `true` (both in `loadEnv()` and `createCorsOptions()`).
- Handles `OPTIONS` preflight requests with status `204`, allowing `GET, POST, PUT, PATCH, DELETE, OPTIONS` and headers `Content-Type, Authorization`.

## 8. Health Check Endpoints

Both endpoints reuse the existing MongoDB connection via `isDatabaseConnected()` — no extra connection is created, and no database credentials or connection strings are exposed.

### `GET /api/v1/health` (Primary)

- **Healthy (`200 OK`):**
  ```json
  {
    "success": true,
    "message": "CareSync API is healthy",
    "data": {
      "status": "ok",
      "service": "caresync-server",
      "database": "connected",
      "uptimeSeconds": 12,
      "timestamp": "2026-12-27T10:00:00.000Z"
    },
    "meta": null
  }
  ```
- **Degraded (`503 Service Unavailable`):**
  ```json
  {
    "success": false,
    "message": "CareSync API is degraded",
    "data": {
      "status": "degraded",
      "service": "caresync-server",
      "database": "disconnected",
      "uptimeSeconds": 12,
      "timestamp": "2026-12-27T10:00:00.000Z"
    },
    "errors": [
      {
        "code": "DATABASE_DISCONNECTED",
        "message": "Database connection is currently unavailable"
      }
    ]
  }
  ```

### `GET /api/health` (Legacy)

Retained unchanged from Stage 01 (returns `HealthReport` directly with `200`/`503`).

## 9. Startup & Graceful Shutdown

In `server/src/server.ts`:

1. Connects once to MongoDB (`connectToDatabase()`).
2. Runs idempotent model initializers for all 10 collections.
3. Starts the Express HTTP server (`app.listen(env.port)`).
4. On `SIGINT` or `SIGTERM` (guarded against duplicate signals):
   - Stops accepting new connections (`server.close()`).
   - Closes idle keep-alive sockets (`server.closeIdleConnections()`).
   - Closes the singleton MongoDB connection (`closeDatabase()`).
   - Forces exit after `10s` if shutdown hangs.
   - Exits cleanly with `0` on success or `1` if closing the server or DB fails.

## 10. Local Development & Verification Commands

```bash
# Development (with file watch)
npm run dev:server

# Verification (run from repo root or server/)
npm --prefix server run typecheck
npm --prefix server run lint
npm --prefix server test
npm --prefix server run build
```

All tests run cleanly offline without connecting to production MongoDB.
