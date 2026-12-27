# CareSync Availability & Slot Management APIs

This document covers the `/api/v1/slots` and `/api/v1/doctors/:doctorId/slots` endpoints implemented in `server/src/modules/slot/` (Stage 03, Part 7).

## 1. Slot Data Model

Defined in `server/src/modules/slot/slot.schema.ts`:
- `doctorId`: `ObjectId` referencing `doctorProfiles._id` (not `users._id`).
- `clinicId`: optional `ObjectId | null` referencing `clinics._id`.
- `date`: `Date` normalized to UTC midnight.
- `startTime` / `endTime`: 24-hour `HH:MM` strings (`endTime > startTime` enforced by MongoDB `$expr` and service validation).
- `consultationFee`: positive finite `number`.
- `consultationMode`: `"online"` | `"in_person"`.
- `status`: `"available"` | `"booked"` | `"blocked"`.

## 2. Endpoints & Permissions

| Method | Path | Access | Description |
| --- | --- | --- | --- |
| `POST` | `/api/v1/slots` | `operator` (approved) | Create an available slot for own `DoctorProfile` |
| `GET` | `/api/v1/slots/me` | `operator` | Paginated own slots with optional `date` & `status` filters |
| `PATCH` | `/api/v1/slots/:id` | `operator` (owner) | Update own non-booked slot |
| `DELETE` | `/api/v1/slots/:id` | `operator` (owner) | Soft-cancel own `"available"` slot (`status: "blocked"`) |
| `GET` | `/api/v1/doctors/:doctorId/slots` | Public | Paginated `"available"` slots for an approved, active doctor |
| `GET` | `/api/v1/slots/:id` | Public | Safe details for an `"available"` slot of an approved, active doctor |

## 3. Validation, Overlap & Duplicate Prevention

- **Doctor identity:** Operator endpoints resolve `DoctorProfile` from `request.user.userId`; `doctorId` in request body is rejected (`400 FIELD_NOT_ALLOWED`).
- **Doctor eligibility:** Only `"approved"` doctor profiles can create slots (`403 PROFILE_NOT_APPROVED`).
- **Past dates:** Dates earlier than today's UTC midnight are rejected (`400 PAST_DATE_NOT_ALLOWED`).
- **Time range:** `endTime <= startTime` is rejected (`400 INVALID_TIME_RANGE`).
- **Clinic validation:** When `clinicId` is supplied, `checkDoctorClinicAssignment()` verifies the clinic exists, is `isActive: true`, and is assigned to the doctor profile.
- **Overlap detection:** Before insert or update (when `status === "available"`), `assertNoSlotOverlap()` queries `{ doctorId, date, status: { $in: ["available", "booked"] }, startTime: { $lt: endTime }, endTime: { $gt: startTime } }` (excluding the current slot on `PATCH`).
- **Exact duplicate prevention:** Unique index `doctorId_1_date_1_startTime_1_endTime_1` rejects identical duplicates with MongoDB error code `11000`, mapped to `409 DUPLICATE_SLOT`.

## 4. Booking Restrictions & Soft Cancellation

- `"booked"` slots cannot be updated (`409 SLOT_BOOKED`) or deleted/cancelled (`409 SLOT_BOOKED`).
- `DELETE /api/v1/slots/:id` transitions `"available"` → `"blocked"` (`updatedAt` updated) rather than physically removing the document, preserving historical appointment references.
- Public endpoints expose only `"available"` slots of `"approved"` profiles with `"active"` owning users.

## 5. Indexes Used

Reuses existing `slots` indexes:
- `doctorId_1_date_1_startTime_1_endTime_1` (unique)
- `doctorId_1_status_1_date_1_startTime_1` (doctor/public availability queries sorted by `date`, `startTime`)

## 6. Concurrency Guarantees & Limitations

- **MongoDB unique index:** `doctorId_1_date_1_startTime_1_endTime_1` enforces exact duplicate slot uniqueness atomically at the database level even under concurrent requests.
- **Overlap check limitation:** `assertNoSlotOverlap()` is a pre-insert/pre-update query and is **not** an atomic range lock in MongoDB without multi-document transactions or a reservation lock. Under concurrent requests creating partially overlapping non-identical ranges (e.g., `09:00-09:30` and `09:15-09:45`), both pre-checks could pass simultaneously.
- **Safe conditional update:** `PATCH` and `DELETE` use conditional `findOneAndUpdate` filters (`status: { $ne: "booked" }` and `status: "available"`) so a concurrent booking transition cannot be overwritten.

## 7. Test Execution

```bash
JWT_ACCESS_SECRET=test-only-ephemeral-secret-key-at-least-32-bytes npm --prefix server test
```
