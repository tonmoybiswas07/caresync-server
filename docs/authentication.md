# CareSync Authentication & Authorization

This document describes the authentication and role-based authorization (RBAC) layer implemented in `server/` as of Stage 03, Part 2. It uses Node's built-in `node:crypto` module (`scrypt` + HMAC-SHA256 JWT) with zero extra runtime dependencies.

## 1. Architecture

```text
server/src/
├── security/
│   ├── password.ts          # scrypt hashing, constant-time verify, dummy hash
│   └── jwt.ts               # RFC 7519 HS256 JWT signing, verification, duration parsing
├── middleware/
│   ├── auth.ts              # authenticate (Bearer JWT + DB check) & authorize(...roles)
│   └── rate-limit.ts        # Bounded in-memory rate limiter for auth endpoints
└── modules/auth/
    ├── auth.validation.ts   # Request validation & public role-injection blocking
    ├── auth.service.ts      # registerUser, loginUser, getCurrentUser, toSafeUser
    ├── auth.controller.ts   # HTTP handlers using sendSuccess / ApiError
    └── auth.routes.ts       # /api/v1/auth router
```

## 2. API Endpoints

All endpoints are mounted under `/api/v1/auth`.

| Method | Path | Middleware | Success | Description |
| --- | --- | --- | --- | --- |
| `POST` | `/api/v1/auth/register` | `authRegisterRateLimiter` | `201` | Public patient registration. Rejects any caller-supplied `role` (`400`) and hardcodes `role: "patient"`. |
| `POST` | `/api/v1/auth/login` | `authLoginRateLimiter` | `200` | Verifies email/password, checks `status === "active"`, returns signed HS256 access token + safe user. |
| `GET` | `/api/v1/auth/me` | `authenticate` | `200` | Returns the authenticated user's profile without `passwordHash`. |
| `POST` | `/api/v1/auth/logout` | `authenticate` | `200` | Stateless acknowledgment (`data.revoked: false`). Clients must discard the token locally. |

## 3. Registration Flow

1. Rate limiter checks client IP (default: `10` requests per `15` minutes).
2. `validateRegisterInput()` trims `name`, trims/lowercases `email`, validates email format, enforces password policy (`8–128` chars, uppercase, lowercase, digit, special character), and **rejects any caller-supplied `role`** with `ROLE_NOT_ALLOWED` (`400`).
3. `registerUser()` checks for an existing account (and handles MongoDB duplicate-key `11000` race) returning `409 EMAIL_ALREADY_EXISTS`.
4. Password is hashed with `hashPassword()` (`scrypt`) before calling `createUser()` with hardcoded `role: "patient"` and `status: "active"`.
5. Response returns `toSafeUser(user)` — `passwordHash` is never returned.

## 4. Login Flow

1. Rate limiter checks client IP (default: `10` requests per `15` minutes).
2. `validateLoginInput()` trims/lowercases `email` and checks non-empty `password` (without running registration complexity rules so policy updates never lock out existing accounts).
3. `loginUser()` loads the user by email. If missing, it runs `verifyPassword()` against a lazily generated random dummy hash to reduce timing differences, then throws `401 Invalid email or password`.
4. Wrong password throws the exact same `401 Invalid email or password` (prevents account enumeration).
5. Inactive or suspended accounts return `403 Account is inactive or suspended`.
6. Valid active users receive `{ accessToken, tokenType: "Bearer", expiresIn, user: toSafeUser(user) }`.

## 5. Password Security

- Algorithm: `node:crypto` `scrypt` (`N=16384`, `r=8`, `p=1`), random 16-byte salt, 32-byte derived key.
- Storage format: `scrypt$16384$8$1$<saltHex>$<hashHex>` (`114` chars; fits `passwordHash` schema max `255`).
- Verification uses `timingSafeEqual` and safely returns `false` on malformed hashes.
- Plaintext passwords and hashes are never logged or returned in API responses.
- `getCurrentUser()` and `authenticate` explicitly project out `passwordHash`, and `toSafeUser()` uses an explicit allow-list.

## 6. JWT Claims & Expiration

- Standard RFC 7519 HS256 JWT (`alg: "HS256"`, `typ: "JWT"`).
- Claims:
  - `sub`: User `_id` (24-hex ObjectId string)
  - `role`: `admin` | `operator` | `patient`
  - `iss`: `"caresync-api"`
  - `iat`: issued-at Unix timestamp (seconds)
  - `exp`: expiration Unix timestamp (seconds)
- Verification strictly enforces `alg === "HS256"`, `typ === "JWT"`, constant-time HMAC signature check, valid `sub`/`role`/`iss`, `iat` clock-skew bound (`<= 60s`), and `exp > now`. Rejects `alg: "none"`, tampered payloads, malformed tokens, and expired tokens.

## 7. Authentication Middleware (`authenticate`)

- Reads `Authorization: Bearer <token>` strictly (missing/malformed → `401`).
- Verifies JWT signature, algorithm, expiration, and claims.
- Queries `users` collection excluding `passwordHash`.
- Rejects with `401` if the user no longer exists, `status !== "active"`, or `user.role !== payload.role` (prevents stale role claims from surviving a role change).
- Attaches `request.user` (`{ id, userId, name, email, role, status: "active", profileImage }`).

## 8. Role-Based Authorization (`authorize(...roles)`)

- Supported roles: `admin`, `operator`, `patient`.
- Returns `401` when `request.user` is missing.
- Returns `403` when `request.user.role` is not in `allowedRoles`.
- Operators are **not** implicitly granted `admin` access.
- All authorization is enforced server-side on the backend.

## 9. Environment Variables

| Variable | Required | Default | Validation |
| --- | --- | --- | --- |
| `JWT_ACCESS_SECRET` | Yes | — | Must be at least `32` characters. Never hardcode or commit. |
| `JWT_ACCESS_EXPIRES_IN` | No | `15m` | Positive duration (`s`, `m`, `h`, `d`), max `30d`. |

Generate a secret locally:

```bash
node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"
```

## 10. Logout & Token Lifecycle Limitations

- CareSync currently uses **stateless short-lived access JWTs** (default `15m`) without a refresh-token or server-side revocation store.
- Calling `POST /api/v1/auth/logout` does **not** invalidate an already-issued token on the server; clients must discard the token locally, and a leaked token remains valid until `exp` (unless the user's account is deactivated/suspended or their role changes, both of which `authenticate` checks against MongoDB on every request).
- **Future hardening:** If immediate logout/revocation is required, introduce a token version field (`tokenVersion`) on `User` or a Redis-backed denylist / hashed refresh-token store.

## 11. Additional Security Decisions & Limitations

- **Single-instance rate limiting:** `createRateLimiter()` stores bounded fixed-window buckets in memory (`maxBuckets: 10_000`). Horizontally scaled Render deployments should use a shared store (e.g., Redis) or edge rate limiting.
- **No password reset / email verification:** Intentionally deferred from this task.
- **No admin/operator seeding endpoint:** Privileged `admin` and `operator` accounts cannot be created via public registration and must be provisioned through trusted admin tooling or controlled migration scripts.
