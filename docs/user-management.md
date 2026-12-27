# CareSync User Profile & Admin Management APIs

This document covers the `/api/v1/users` endpoints implemented in `server/src/modules/user/` (Stage 03, Part 3). It reuses the existing `User` schema (`additionalProperties: false`), `authenticate`/`authorize` middleware, `scrypt` password utilities, `validatePasswordComplexity()`, and `toSafeUser()`.

## 1. Endpoints & Role Access Matrix

| Method | Path | Access | Description |
| --- | --- | --- | --- |
| `GET` | `/api/v1/users/me` | Any authenticated user | Retrieve own safe profile |
| `PATCH` | `/api/v1/users/me` | Any authenticated user | Update own editable fields (`name`, `profileImage`) |
| `PATCH` | `/api/v1/users/me/password` | Any authenticated user | Change own password |
| `PATCH` | `/api/v1/users/me/avatar` | Any authenticated user | Update or clear `profileImage` URL/path |
| `GET` | `/api/v1/users` | `admin` only | Paginated list with search, `role`, and `status` filters |
| `GET` | `/api/v1/users/:id` | `admin` only | Fetch a single user's safe profile |
| `PATCH` | `/api/v1/users/:id/status` | `admin` only | Update account `status` (`active`, `inactive`, `suspended`) |
| `PATCH` | `/api/v1/users/:id/deactivate` | `admin` only | Soft-deactivate user (`status: "inactive"`) |

Unauthenticated requests receive `401`. Non-admin requests to admin endpoints receive `403`. `passwordHash` is excluded by MongoDB projection and allow-list mapping on every response.

## 2. Editable vs Protected Fields

The current `User` schema stores `_id`, `name`, `email`, `passwordHash`, `role`, `status`, `profileImage`, `createdAt`, and `updatedAt`. No schema fields were added.

- **Editable via `PATCH /api/v1/users/me`:** `name` (trimmed, 1–100 chars), `profileImage` (safe `http(s)` URL without embedded credentials, single-`/` internal path, or `null` to clear; max 2048 chars).
- **Explicitly rejected (`400 FIELD_NOT_ALLOWED`):** `role`, `status`, `passwordHash`, `email`, `_id`, `createdAt`, `updatedAt`, `verificationStatus`, `permissions`, and any unsupported fields (such as `phone`, `dateOfBirth`, `gender`, `address`).

## 3. Avatar / Profile Image

No cloud storage or multipart upload infrastructure exists in this repository yet, so `PATCH /api/v1/users/me/avatar` accepts a validated JSON payload:

```json
{
  "profileImage": "https://cdn.example.com/avatars/user.png"
}
```

Passing `{ "profileImage": null }` clears the avatar. `javascript:`, `data:`, `vbscript:`, protocol-relative `//host`, embedded URL credentials, whitespace, control characters, and path traversal segments are rejected. Binary file upload / cloud storage integration is deferred to a future task.

## 4. Password Change Behavior

`PATCH /api/v1/users/me/password` requires:

```json
{
  "currentPassword": "OldPassword123!",
  "newPassword": "NewPassword456@"
}
```

- Verifies `currentPassword` using `verifyPassword()` (`401 INVALID_CURRENT_PASSWORD` on mismatch).
- Reuses `validatePasswordComplexity()` from `auth.validation.ts` (`8–128` chars, upper, lower, digit, special char) and rejects reusing the current password (`400 SAME_PASSWORD`).
- Hashes `newPassword` with `scrypt` and updates only `passwordHash` and `updatedAt`.
- **Stateless JWT limitation:** Because the current `User` schema has no `tokenVersion` field and uses stateless short-lived (`15m`) HS256 access tokens, previously issued access tokens remain valid until expiration after a password change.

## 5. Admin Listing, Pagination & Filters

`GET /api/v1/users?page=1&limit=20&search=alice&role=patient&status=active`

- `page`: positive integer (default `1`).
- `limit`: integer `1–100` (default `20`).
- `search`: optional string (max `100` chars), escaped before regex matching `name` or `email` case-insensitively.
- `role`: `admin` | `operator` | `patient`.
- `status`: `active` | `inactive` | `suspended`.
- Response `meta`: `{ page, limit, total, totalPages }`.

## 6. Account Status & Soft Deactivation

- `PATCH /api/v1/users/:id/status` accepts only `{ "status": "active" | "inactive" | "suspended" }`. Supplying `role` or other fields returns `400 FIELD_NOT_ALLOWED`.
- `PATCH /api/v1/users/:id/deactivate` sets `status: "inactive"` without physically deleting the document, preserving historical references from appointments, payments, prescriptions, and reviews.
- Both endpoints prevent deactivating or suspending the **last active administrator** (`409 LAST_ACTIVE_ADMIN`).
- Once inactive or suspended, the user cannot log in (`403`) or use existing tokens (`401` in `authenticate`).

## 7. Error Responses

All errors use the standard `{ success: false, message, errors }` envelope:

- `400`: `INVALID_OBJECT_ID`, `FIELD_NOT_ALLOWED`, `EMPTY_UPDATE`, `INVALID_NAME`, `INVALID_PROFILE_IMAGE`, `INVALID_STATUS`, `INVALID_QUERY_PARAM`, `WEAK_PASSWORD`, `SAME_PASSWORD`.
- `401`: missing/invalid authentication or `INVALID_CURRENT_PASSWORD`.
- `403`: non-admin calling admin endpoints.
- `404`: `USER_NOT_FOUND`.
- `409`: `LAST_ACTIVE_ADMIN`.
