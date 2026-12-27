# Admin & Operator Management APIs (Stage 03 — Part 12)

## Overview

Stage 03 Part 12 adds the Admin Management module (`src/modules/admin/`) mounted at `/api/v1/admin`, while reusing the existing User Management (`/api/v1/users`) and Doctor Profile Management (`/api/v1/doctor-profiles`) services so no duplicate endpoints or user systems are introduced.

All `/api/v1/admin/*` routes enforce `authenticate` and `authorize("admin")`.

---

## Endpoints

### Admin Dashboard & Operator Management (`/api/v1/admin`)

| Method | Path | Role | Description |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/v1/admin/dashboard` | `admin` | Aggregated platform summary (users by role, doctor verification counts, appointments by status, successful payments count & total, 5 most recent users & appointments). |
| `GET` | `/api/v1/admin/operators` | `admin` | Paginated list of `role: "operator"` accounts with optional `?page`, `?limit`, `?status`, `?search` (name/email), joined with each operator's `DoctorProfile` summary in a single batch query (no N+1). |
| `GET` | `/api/v1/admin/operators/:id` | `admin` | Safe operator user profile plus associated `DoctorProfile` (`404` if missing or not an operator). |
| `PATCH` | `/api/v1/admin/operators/:id/status` | `admin` | Update an operator's account status (`active`, `inactive`, `suspended`) by reusing `updateUserStatus()`. Rejects disallowed body fields (e.g., `role`, `passwordHash`). |
| `GET` | `/api/v1/admin/doctor-verifications` | `admin` | Paginated doctor verification queue (defaults to `verificationStatus=pending`; supports `?specialization`). Reuses `listDoctorProfiles()`. |

### Reused Admin Endpoints

- **Users (`/api/v1/users`):** `GET /`, `GET /:id`, `PATCH /:id/status`, `PATCH /:id/deactivate`
- **Doctor Profiles (`/api/v1/doctor-profiles`):** `GET /`, `GET /:id`, `PATCH /:id/verification`, `PATCH /:id/availability`

---

## Dashboard Aggregation

`GET /api/v1/admin/dashboard` runs parallel MongoDB aggregations (`$group`, `$match`, `$project`) and projected `.limit(5)` queries:

- `users`: `{ total, patients, operators, admins }`
- `doctors`: `{ approved, pendingVerification, rejected }`
- `appointments`: `{ total, pending, confirmed, inProgress, completed, cancelled }`
- `payments`: `{ successfulCount, successfulAmount }` (filtered early with `$match: { status: "paid" }`)
- `recentUsers`: safe projection excluding `passwordHash`
- `recentAppointments`: explicit projection excluding private medical fields (`reasonForVisit`, `symptoms`)

Empty collections safely return `0` counts and empty arrays.

---

## Security & Verification Rules

- **Separation of concerns:** Operator account `status` (`active` / `inactive` / `suspended`) and `DoctorProfile.verificationStatus` (`pending` / `approved` / `rejected`) are managed independently.
- **Approval completeness gate:** `updateDoctorVerification()` in `doctor-profile.service.ts` validates required professional fields (`professionalTitle`, `specialization`, `qualifications`, `experienceYears >= 0`, `consultationFee >= 0`, `languages`, `licenseNumber`, `licenseDocuments`) before setting `verificationStatus: "approved"`.
- **Last active admin protection:** Reused `assertNotLastActiveAdmin()` in `user.service.ts` prevents deactivating or suspending the last active admin (`409 Conflict`).
- **No physical user deletion:** Soft deactivation (`status: "inactive"`) preserves historical appointments, payments, prescriptions, and reviews.
- **No public role escalation:** Self-service user updates reject `role` and protected fields.

---

## Known Limitations

- The current `DoctorProfile` schema does not include `rejectionReason` or a verification audit log array, so verification decisions update `verificationStatus` and `updatedAt` without storing a free-text rejection reason or history.
- License document authenticity cannot be verified automatically; the backend only verifies that required metadata/document references are present before approval.
- No role-change endpoint is exposed yet; user roles remain assigned at account creation/seeding time.

---

## Verification

```bash
npm --prefix server run typecheck
npm --prefix server run lint
npm --prefix server run build
cd server && JWT_ACCESS_SECRET=test-only-ephemeral-secret-at-least-32-bytes node --import tsx --test src/tests/admin-management.test.ts
JWT_ACCESS_SECRET=test-only-ephemeral-secret-at-least-32-bytes npm --prefix server test
```
