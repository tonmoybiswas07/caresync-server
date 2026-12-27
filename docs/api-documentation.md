# CareSync Backend API Documentation (Stage 03 Final)

## Base URL & Versioning

- **Versioned API Base:** `/api/v1` (e.g., `http://localhost:5001/api/v1`)
- **Legacy Health Route:** `GET /api/health` (preserved for existing monitors)
- **OpenAPI 3.1 Spec:** [openapi.yaml](./openapi.yaml)
- **Total Registered Routes:** **76** routes under `/api/v1` + **1** legacy route (`GET /api/health`) = **77** route handlers.

---

## Response Envelopes

### Success
```json
{
  "success": true,
  "message": "Request successful",
  "data": {},
  "meta": null
}
```
Paginated endpoints populate `meta` with `{ page, limit, total, totalPages }`.

### Error
```json
{
  "success": false,
  "message": "Validation failed",
  "errors": [{ "field": "email", "code": "INVALID_EMAIL", "message": "Invalid email" }]
}
```
In `NODE_ENV=production`, stack traces and internal database errors are never exposed.

---

## Authentication

- **Mechanism:** Bearer JWT (`Authorization: Bearer <token>`)
- **Roles:** `admin`, `operator`, `patient`
- **Public registration** (`POST /api/v1/auth/register`) always assigns `role: "patient"`.
- Inactive or suspended accounts are rejected during login and inside the `authenticate` middleware.

---

## Module Implementation Inventory

| # | Module | Prefix | Routes | Status |
| :--- | :--- | :--- | :---: | :--- |
| 1 | Backend Foundation & Health | `/api/v1/health` (+ `/api/health`) | 2 | Implemented |
| 2 | Authentication & JWT Auth | `/api/v1/auth` | 4 | Implemented |
| 3 | User Management | `/api/v1/users` | 8 | Implemented |
| 4 | Doctor Profile Management | `/api/v1/doctor-profiles` | 9 | Implemented |
| 5 | Department Management | `/api/v1/departments` | 5 | Implemented |
| 6 | Clinic Management | `/api/v1/clinics` | 5 | Implemented |
| 7 | Doctor Search & Filtering | `/api/v1/doctors` | 3 | Implemented |
| 8 | Availability & Slot Management | `/api/v1/slots` | 5 | Implemented |
| 9 | Appointment Booking | `/api/v1/appointments` | 6 | Implemented |
| 10 | SSLCommerz Sandbox Payments | `/api/v1/payments` | 7 | Implemented |
| 11 | Prescription Management | `/api/v1/prescriptions` | 5 | Implemented |
| 12 | Review Management | `/api/v1/reviews` | 5 | Implemented |
| 13 | Notification Management | `/api/v1/notifications` | 8 | Implemented |
| 14 | Admin & Operator Management | `/api/v1/admin` | 5 | Implemented |

Detailed module guides live alongside this file in `server/docs/`.

---

## Key Cross-Module Rules & Doctor ID Mapping

- **Doctor ID mapping:**
  - `Slot.doctorId` and `Appointment.doctorId` reference **`DoctorProfile._id`**.
  - `Prescription.doctorId` and `Review.doctorId` reference **`User._id`** (mapped through `DoctorProfile.userId`).
  - Public endpoints resolve the mapping transparently without migrating existing collections.
- **Double-booking prevention:** `POST /api/v1/appointments` uses a MongoDB transaction with conditional atomic `findOneAndUpdate({ _id, status: "available" })` plus partial unique active-appointment index protection. **MongoDB Atlas / replica set is required for multi-document transactions in production.**
- **Payment safety:** SSLCommerz Sandbox callbacks (`POST /payments/success`, `POST /payments/ipn`) always perform server-to-server Order Validation API checks (`tran_id`, `amount`, `currency`, `status`, `risk_level`). Duplicate callbacks are idempotent and cannot overwrite a verified `paid` payment.
- **Notifications:** `emitNotificationSafely()` runs post-commit, deduplicates by `(recipientId, type, relatedId, relatedModel)`, and never fails a committed business operation.

---

## Environment & Render Deployment Readiness

Required environment variables (documented with safe placeholders in `server/.env.example`):

- `NODE_ENV`, `PORT`
- `CORS_ORIGIN`, `CORS_CREDENTIALS` (never pair wildcard `*` with `CORS_CREDENTIALS=true`)
- `MONGODB_URI`, `MONGODB_DB_NAME`
- `JWT_ACCESS_SECRET` (minimum 32 chars), `JWT_ACCESS_EXPIRES_IN`
- `SSLCOMMERZ_STORE_ID`, `SSLCOMMERZ_STORE_PASSWORD`, `SSLCOMMERZ_BASE_URL` (default `https://sandbox.sslcommerz.com`), `CLIENT_URL`, `SERVER_URL`

**Render checklist:**
- Build command: `npm run build`
- Start command: `npm start`
- Health check path: `/api/v1/health`
- Graceful shutdown handles `SIGINT` and `SIGTERM` and closes the single shared MongoDB client.

---

## Known Limitations

- `DoctorProfile` has no `departmentId` reference (uses `specialization` string instead).
- `DoctorProfile` has no `rejectionReason` or verification audit history fields yet.
- `appointment_rescheduled` notification type exists in enum but no reschedule endpoint is implemented in Stage 03.
- In-app notifications only (no email/SMS/push providers).
- Stateless JWT logout does not maintain a server-side token revocation list.
- Automated tests run against an isolated in-memory fake MongoDB/transactional client with mocked SSLCommerz HTTP calls; a live Atlas replica-set integration suite has not been executed against production/staging.

---

## Running Verification Locally

```bash
npm --prefix server run typecheck
npm --prefix server run lint
npm --prefix server run build
JWT_ACCESS_SECRET=test-only-ephemeral-secret-at-least-32-bytes npm --prefix server test
```
