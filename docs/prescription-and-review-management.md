# CareSync Prescription & Review Management APIs

This document covers the `/api/v1/prescriptions` and `/api/v1/reviews` endpoints implemented in `server/src/modules/prescription/` and `server/src/modules/review/` (Stage 03, Part 10).

## 1. Doctor ID Relationship Semantics

CareSync uses two distinct `doctorId` target types across collections:
- `slots.doctorId` and `appointments.doctorId` store **`doctorProfiles._id`**.
- `prescriptions.doctorId` and `reviews.doctorId` store **`users._id`**.

Both services resolve the mapping deterministically through `doctorProfiles.userId`:
- When issuing a prescription, `issuePrescription()` resolves the operator's `DoctorProfile` by `userId`, verifies `appointment.doctorId.equals(doctorProfile._id)`, and stores `doctorProfile.userId` in `prescriptions.doctorId`.
- When submitting a review, `submitReview()` loads the appointment's `DoctorProfile` by `appointment.doctorId` and stores `doctorProfile.userId` in `reviews.doctorId`.
- When listing public doctor reviews (`GET /api/v1/reviews/doctor/:doctorId`), `:doctorId` is `doctorProfiles._id`, which is resolved to `doctorProfile.userId` to query `reviews.doctorId`.

## 2. Prescription APIs (`/api/v1/prescriptions`)

| Method | Path | Access | Description |
| --- | --- | --- | --- |
| `POST` | `/api/v1/prescriptions` | `operator` (owner) | Issue prescription for an `in_progress` or `completed` appointment |
| `GET` | `/api/v1/prescriptions/me` | `patient` | Paginated own prescriptions |
| `GET` | `/api/v1/prescriptions/doctor/me` | `operator` | Paginated prescriptions issued by own doctor account |
| `GET` | `/api/v1/prescriptions/:id` | `patient` (owner), `operator` (issuer), `admin` | Retrieve single prescription (`403` for unauthorized access) |
| `PATCH` | `/api/v1/prescriptions/:id` | `operator` (issuer) | Update clinical fields while appointment is `in_progress` or `completed` |

- `patientId` and `doctorId` are derived from the authenticated user and appointment; never trusted from request body.
- Duplicate prescriptions per `appointmentId` are rejected (`409 PRESCRIPTION_ALREADY_EXISTS`, backed by unique index `appointmentId_1`).

## 3. Review APIs (`/api/v1/reviews`)

| Method | Path | Access | Description |
| --- | --- | --- | --- |
| `POST` | `/api/v1/reviews` | `patient` (owner) | Submit integer `1–5` rating & optional comment for a `completed` appointment |
| `GET` | `/api/v1/reviews/me` | `patient` | Paginated own reviews |
| `GET` | `/api/v1/reviews/doctor/:doctorId` | Public | Paginated visible reviews for an `approved`, `active` doctor |
| `PATCH` | `/api/v1/reviews/:id` | `patient` (owner) | Update `rating` and/or `comment` |
| `DELETE` | `/api/v1/reviews/:id` | `patient` (owner), `admin` | Delete review and recalculate doctor aggregates |

## 4. Doctor Rating Aggregation

- `submitReview()`, `updateMyReview()`, and `deleteReviewForActor()` run inside `session.withTransaction()`.
- After each mutation, `recalculateDoctorRatingAggregates()` executes a MongoDB `$group` aggregation over all `{ doctorId: doctorUserId, isVisible: true }` reviews and updates `DoctorProfile.averageRating` (rounded to 2 decimals) and `DoctorProfile.totalReviews` atomically—preventing drift under concurrent edits or deletions.

## 5. Test Execution

```bash
JWT_ACCESS_SECRET=test-only-ephemeral-secret-at-least-32-bytes npm --prefix server test
```
