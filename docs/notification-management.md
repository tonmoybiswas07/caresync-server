# Notification Management APIs (Stage 03 — Part 11)

## Overview

The Notification Management module (`src/modules/notification/`) provides authenticated user notification inbox endpoints, an administrative system notification endpoint, strict content/URL sanitization, and non-fatal deduplicated event emissions from CareSync's core clinical and payment workflows.

All routes are mounted under `/api/v1/notifications` via `src/routes/index.ts`.

---

## Endpoints

### Authenticated User Endpoints (`patient`, `operator`, `admin`)

All endpoints derive `recipientId` strictly from the authenticated JWT user (`req.user.userId`). Client-supplied `recipientId` query or body values are never used for ownership.

| Method | Path | Description |
| :--- | :--- | :--- |
| `GET` | `/api/v1/notifications/me` | Paginated list of the authenticated user's notifications, sorted newest first (`createdAt: -1, _id: -1`). Supports `?page=1&limit=10&isRead=true\|false`. |
| `GET` | `/api/v1/notifications/unread-count` | Efficient MongoDB `countDocuments({ recipientId, isRead: false })` count for the authenticated user. |
| `GET` | `/api/v1/notifications/:id` | Fetch a single notification owned by the authenticated user (`403` if owned by another user). |
| `PATCH` | `/api/v1/notifications/:id/read` | Mark a single owned notification as read (`isRead: true`, `readAt: new Date()`). |
| `PATCH` | `/api/v1/notifications/:id/unread` | Mark a single owned notification as unread (`isRead: false`, `readAt: null`). |
| `PATCH` | `/api/v1/notifications/read-all` | Mark all unread notifications for the authenticated user as read. |
| `DELETE` | `/api/v1/notifications/:id` | Delete a single owned notification (`403` if owned by another user). |

### Admin Endpoint (`admin` only)

| Method | Path | Description |
| :--- | :--- | :--- |
| `POST` | `/api/v1/notifications/system` | Create a targeted system notification (`recipientId`, `title`, `message`, optional `actionUrl`; `type` is fixed to `"system"`). Verifies the target recipient exists in `users`. |

---

## Security & Validation Rules

- **Plain-text content enforcement:** `title` (1–160 chars) and `message` (1–1000 chars) reject HTML tags (`<...>`) as well as credential-leakage patterns in `notification.model.ts`.
- **Safe internal navigation URLs:** `actionUrl` accepts only safe internal relative paths starting with a single `/` (e.g., `/appointments/123`, `/dashboard`), rejecting external `http://`/`https://` URLs, protocol-relative `//example.com` URLs, `javascript:`, `data:`, `vbscript:`, and control characters.
- **Recipient isolation:** `GET /:id`, `PATCH /:id/read`, `PATCH /:id/unread`, and `DELETE /:id` load the target document and verify `notification.recipientId.equals(actorUserId)` before returning or mutating data.
- **Safe response projection:** `toSafeNotification` returns only explicit safe fields (`id`, `recipientId`, `senderId`, `type`, `title`, `message`, `relatedId`, `relatedModel`, `isRead`, `readAt`, `actionUrl`, `createdAt`).

---

## Event Integrations

`emitNotificationSafely()` writes notifications after the primary business operation succeeds, deduplicates by `(recipientId, type, relatedId, relatedModel)` so retried callbacks/requests do not emit duplicates, and catches/logs persistence errors without failing the primary operation:

| Event | Trigger Location | Recipient(s) |
| :--- | :--- | :--- |
| `appointment_booked` | `appointment.service.ts` (`bookAppointment`) | Patient + Doctor (`DoctorProfile.userId`) |
| `appointment_confirmed` | `appointment.service.ts` (`updateAppointmentStatus`) | Patient |
| `appointment_completed` | `appointment.service.ts` (`updateAppointmentStatus`) | Patient |
| `appointment_cancelled` | `appointment.service.ts` (`cancelAppointment`, `updateAppointmentStatus`) | Other party (Doctor on patient cancel; Patient on doctor/admin cancel) |
| `payment_success` | `payment.service.ts` (`verifySslCommerzPayment`) | Patient |
| `payment_failed` | `payment.service.ts` (`handleSslCommerzFailureOrCancel`) | Patient |
| `prescription_created` | `prescription.service.ts` (`issuePrescription`) | Patient |
| `review_received` | `review.service.ts` (`submitReview`) | Doctor (`DoctorProfile.userId`) |

> **Note on `appointment_rescheduled`:** The `NotificationType` enum includes `"appointment_rescheduled"`, and the current Stage 03 Appointment module does not yet implement an appointment reschedule endpoint. No fake reschedule event was invented; once a reschedule workflow is added, it can call `emitNotificationSafely()` with `type: "appointment_rescheduled"`.

---

## Database Indexes

Existing indexes in `src/modules/notification/notification.schema.ts` already match the module's query patterns:

- `{ recipientId: 1, createdAt: -1 }` (`recipientId_1_createdAt_-1`) — covers paginated `GET /me` sorted newest first.
- `{ recipientId: 1, isRead: 1, createdAt: -1 }` (`recipientId_1_isRead_1_createdAt_-1`) — covers `GET /unread-count`, `PATCH /read-all`, and `GET /me?isRead=...`.
- `{ senderId: 1 }` (`senderId_1`).

No duplicate indexes were added.

---

## Verification

```bash
npm --prefix server run typecheck
npm --prefix server run lint
npm --prefix server run build
JWT_ACCESS_SECRET=test-only-ephemeral-secret-at-least-32-bytes npm --prefix server test
```
