# CareSync Appointment Booking & Double-Booking Prevention

This document covers the `/api/v1/appointments` endpoints implemented in `server/src/modules/appointment/` (Stage 03, Part 8).

## 1. Data Model & Statuses

Defined in `server/src/modules/appointment/appointment.schema.ts`:
- `status`: `"pending"` | `"confirmed"` | `"in_progress"` | `"completed"` | `"cancelled"` (default `"pending"`).
- `paymentStatus`: `"unpaid"` | `"paid"` | `"refunded"` | `"failed"` (default `"unpaid"`).
- `consultationMode`: `"online"` | `"in_person"`.
- `doctorId`: references `doctorProfiles._id` (not `users._id`).
- `patientId` & `cancelledBy`: reference `users._id`.
- `slotId`: references `slots._id`.

## 2. Endpoints & Role Rules

| Method | Path | Access | Description |
| --- | --- | --- | --- |
| `POST` | `/api/v1/appointments` | `patient` | Atomically reserve a slot and create a `pending`/`unpaid` appointment |
| `GET` | `/api/v1/appointments/me` | `patient` | Paginated own appointments (`status`, `date` filters) |
| `GET` | `/api/v1/appointments/doctor/me` | `operator` | Paginated appointments for own `DoctorProfile` with minimal patient display info |
| `GET` | `/api/v1/appointments/:id` | `patient`, `operator`, `admin` | View appointment (ownership enforced for patient & operator) |
| `PATCH` | `/api/v1/appointments/:id/cancel` | `patient`, `operator`, `admin` | Atomically cancel active appointment and release slot if unowned |
| `PATCH` | `/api/v1/appointments/:id/status` | `operator`, `admin` | Transition status (`pending` -> `confirmed` -> `in_progress` -> `completed`, or `cancelled`) |

## 3. Atomic Slot Reservation & Double-Booking Prevention

1. **MongoDB Transaction (`session.withTransaction`):**
   - `bookAppointment()` starts a `ClientSession` from `getMongoClient()`.
   - Atomically reserves the slot via `slots.findOneAndUpdate({ _id: slotId, status: "available", date: { $gte: todayUtc } }, { $set: { status: "booked", updatedAt: now } }, { returnDocument: "before", session })`.
   - If no document matches, queries `{ _id: slotId }` to return `404 SLOT_NOT_FOUND`, `400 PAST_SLOT_NOT_ALLOWED`, or `409 SLOT_NOT_AVAILABLE` and aborts.
   - Verifies `DoctorProfile.verificationStatus === "approved"`, `User.status === "active"`, optional `Clinic.isActive === true`, and `consultationMode` match inside the same session.
   - Inserts the `AppointmentDocument` with `{ session }`, deriving `consultationFee`, `doctorId`, `clinicId`, `appointmentDate`, `startTime`, `endTime` exclusively from the database `Slot` record.
   - If any check or insert fails, `withTransaction` aborts and rolls back `slots.status` to `"available"`.
2. **Partial Unique Index Safeguard:**
   - `appointments.slotId_1_active_unique` (`unique: true`, `partialFilterExpression: { status: { $in: ["pending", "confirmed", "in_progress"] } }`) guarantees at the database level that at most one active appointment can exist per slot, while allowing cancelled/completed history to remain stored and slots to be rebooked after cancellation.

## 4. Cancellation & Status Transitions

- **Cancellation (`PATCH /:id/cancel`):** Runs in a transaction; rejects `completed`/`cancelled` (`409`), sets `status: "cancelled"`, `cancelledBy`, `cancellationReason`, and releases the slot (`status: "available"`) **only** if no other active appointment references `slotId`. Historical appointment records are never deleted.
- **Status lifecycle (`PATCH /:id/status`):**
  - `pending` -> `confirmed` | `cancelled`
  - `confirmed` -> `in_progress` | `cancelled`
  - `in_progress` -> `completed` (sets `completedAt`) | `cancelled`
  - `completed` / `cancelled` -> terminal (no further transitions).

## 5. Payment Separation & Deployment Requirements

- Payment gateway integration (SSLCommerz / Stripe) is intentionally decoupled; bookings start as `status: "pending"`, `paymentStatus: "unpaid"`.
- **Transaction deployment requirement:** MongoDB multi-document transactions require a replica set (standard on MongoDB Atlas). If `getMongoClient()` is unavailable, `bookAppointment()` fails explicitly with `500` rather than falling back to an unsafe non-atomic check-then-insert workflow.

## 6. Test Execution

```bash
JWT_ACCESS_SECRET=test-only-ephemeral-secret-key-at-least-32-bytes npm --prefix server test
```
