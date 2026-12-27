# CareSync Doctor Profile Management APIs

This document covers the `/api/v1/doctor-profiles` endpoints implemented in `server/src/modules/doctor-profile/` (Stage 03, Part 4). It reuses the existing `DoctorProfile` schema (`additionalProperties: false`), `createDoctorProfile()` / `validateClinicIds()` model helpers, `authenticate` / `authorize` middleware, and standard API response/error utilities.

## 1. Endpoints & Role Access Matrix

| Method | Path | Role | Description |
| --- | --- | --- | --- |
| `POST` | `/api/v1/doctor-profiles/me` | `operator` | Create own doctor profile (`verificationStatus: "pending"`, `isAvailable: false`) |
| `GET` | `/api/v1/doctor-profiles/me` | `operator` | Retrieve own doctor profile (`404` if none exists) |
| `PATCH` | `/api/v1/doctor-profiles/me` | `operator` | Update editable professional fields & `clinicIds` |
| `PATCH` | `/api/v1/doctor-profiles/me/availability` | `operator` | Toggle own `isAvailable` (requires `verificationStatus === "approved"` to enable) |
| `POST` | `/api/v1/doctor-profiles/me/submit-verification` | `operator` | Re-submit a `rejected` profile for verification (`pending`) |
| `GET` | `/api/v1/doctor-profiles` | `admin` | Paginated list with `verificationStatus` and `specialization` filters |
| `GET` | `/api/v1/doctor-profiles/:id` | `admin` | Retrieve a single doctor profile by ID |
| `PATCH` | `/api/v1/doctor-profiles/:id/verification` | `admin` | Approve or reject a doctor profile (`approved` / `rejected`) |
| `PATCH` | `/api/v1/doctor-profiles/:id/availability` | `admin` | Admin toggle of `isAvailable` (requires `approved` to enable) |

Unauthenticated requests receive `401`. Patients and unauthorized roles receive `403`.

## 2. DoctorProfile-to-User Relationship

- `doctorProfiles.userId` is a unique `ObjectId` referencing `users._id` where `role === "operator"`.
- Operator endpoints always derive `userId` from `request.user.userId` (verified JWT) and reject any `userId` in the request body (`400 FIELD_NOT_ALLOWED`).
- Duplicate profiles for the same `userId` are rejected (`409 DOCTOR_PROFILE_ALREADY_EXISTS`).

## 3. Editable vs Protected Fields

- **Editable by operator (`/me`):** `professionalTitle`, `specialization`, `qualifications`, `experienceYears` (`0–80`), `consultationFee` (`>= 0`), `bio` (`0–2000`), `languages`, `clinicIds` (array of up to `50` clinic IDs), `licenseNumber`, `licenseDocuments`.
- **Protected (rejected with `400 FIELD_NOT_ALLOWED` on operator requests):** `userId`, `verificationStatus`, `averageRating`, `totalReviews`, `isAvailable`, `_id`, `createdAt`, `updatedAt`.

## 4. Clinic Reference Validation

- Every ID in `clinicIds` is validated as a 24-character hex `ObjectId` with no duplicates.
- `validateClinicIds()` in `doctor-profile.model.ts` queries the `clinics` collection to verify every clinic exists and has `isActive: true` (`CLINIC_NOT_FOUND` / `CLINIC_INACTIVE` / `DUPLICATE_CLINIC_ID`).
- Clinic ownership and clinic documents are never modified from this module.

## 5. Verification Workflow & Re-Verification Policy

- Valid `verificationStatus` values in the schema are `"pending"`, `"approved"`, and `"rejected"`.
- Newly created profiles start as `"pending"` with `isAvailable: false`.
- **Re-verification policy:** If an `"approved"` profile modifies verification-sensitive fields (`specialization`, `qualifications`, `licenseNumber`, or `licenseDocuments`) via `PATCH /api/v1/doctor-profiles/me`, `verificationStatus` automatically resets to `"pending"` and `isAvailable` resets to `false` for admin re-review.
- **Submission (`POST /me/submit-verification`):** Allows `"rejected"` profiles with complete professional/license fields to transition back to `"pending"`. Rejects `"pending"` (`409 VERIFICATION_ALREADY_PENDING`) and `"approved"` (`409 ALREADY_VERIFIED`) profiles.
- **Admin review (`PATCH /:id/verification`):** Accepts `{ "verificationStatus": "approved" | "rejected" }`. Same-status transitions (`approved -> approved`, `rejected -> rejected`) return `409 INVALID_VERIFICATION_TRANSITION`. Rejecting a profile also sets `isAvailable: false`.

## 6. Example Requests

### Create Own Profile (`POST /api/v1/doctor-profiles/me`)

```json
{
  "professionalTitle": "Senior Consultant Cardiologist",
  "specialization": "Cardiology",
  "qualifications": ["MBBS", "MD (Cardiology)"],
  "experienceYears": 10,
  "consultationFee": 1200,
  "bio": "Experienced specialist in interventional cardiology.",
  "languages": ["English", "Bengali"],
  "clinicIds": ["660f1a2b3c4d5e6f7a8b9c0d"],
  "licenseNumber": "BMDC-98765",
  "licenseDocuments": ["https://cdn.example.com/licenses/bmdc-98765.pdf"]
}
```

### Admin Verify (`PATCH /api/v1/doctor-profiles/:id/verification`)

```json
{
  "verificationStatus": "approved"
}
```

## 7. Test Execution

```bash
JWT_ACCESS_SECRET=test-only-ephemeral-secret-key-at-least-32-bytes npm --prefix server test
```

## 8. Known Limitations

- The current `DoctorProfile` schema (`additionalProperties: false`) has no `rejectionReason`, `verifiedBy`, or `verifiedAt` fields, so those are intentionally not stored.
- Public doctor discovery/search endpoints and appointment/slot APIs are out of scope for Part 4.
- Automated tests run against an isolated in-memory fake DB without connecting to production MongoDB.
