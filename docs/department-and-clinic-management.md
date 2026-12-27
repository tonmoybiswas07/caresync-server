# CareSync Department & Clinic Management APIs

This document covers the `/api/v1/departments` and `/api/v1/clinics` endpoints implemented in `server/src/modules/department/` and `server/src/modules/clinic/` (Stage 03, Part 5).

## 1. Department APIs (`/api/v1/departments`)

| Method | Path | Access | Description |
| --- | --- | --- | --- |
| `POST` | `/api/v1/departments` | `admin` | Create department (validates name/slug uniqueness) |
| `GET` | `/api/v1/departments` | Public | Paginated list of active (`isActive: true`) departments, searchable by `name` |
| `GET` | `/api/v1/departments/:id` | Public | Retrieve single active department by ObjectId (`404` if missing or inactive) |
| `PATCH` | `/api/v1/departments/:id` | `admin` | Update allowed fields (`name`, `slug`, `description`, `icon`, `image`, `isActive`, `displayOrder`) |
| `DELETE` | `/api/v1/departments/:id` | `admin` | Soft-deactivate department (`isActive: false`) |

## 2. Clinic APIs (`/api/v1/clinics`)

| Method | Path | Access | Description |
| --- | --- | --- | --- |
| `POST` | `/api/v1/clinics` | `admin` | Create clinic (validates `address`, GeoJSON `Point` location, `email`, `phone`, `openingHours`, unique `slug`) |
| `GET` | `/api/v1/clinics` | Public | Paginated list of active (`isActive: true`) clinics, filterable by `city` and `search` (`name`, `address`, `city`, `state`, `country`) |
| `GET` | `/api/v1/clinics/:id` | Public | Retrieve single active clinic by ObjectId (`404` if missing or inactive) |
| `PATCH` | `/api/v1/clinics/:id` | `admin` | Update allowed clinic fields (rejects `_id`, `createdAt`, `updatedAt`, and unknown keys) |
| `DELETE` | `/api/v1/clinics/:id` | `admin` | Soft-deactivate clinic (`isActive: false`) if not referenced by any `DoctorProfile.clinicIds`; otherwise `409 CLINIC_IN_USE` |

## 3. Pagination & Filtering

- `page`: positive integer (default `1`).
- `limit`: integer `1–100` (default `20`).
- `search`: trimmed string (max `100` chars), regex-escaped before case-insensitive matching.
- Response `meta`: `{ page, limit, total, totalPages }`.

## 4. Relationship Behavior

- **DoctorProfile ↔ Department:** The current `DoctorProfile` schema has **no** `departmentId` field; it models medical specialty using `specialization: string`. No `departmentId` field was added. Soft-deactivating a department (`isActive: false`) preserves all existing specialization strings.
- **DoctorProfile ↔ Clinic:** `doctorProfiles.clinicIds` stores an array of `ObjectId` references to `clinics._id`.
  - `validateClinicIds()` in `doctor-profile.model.ts` enforces that newly associated clinics exist and have `isActive: true`.
  - `DELETE /api/v1/clinics/:id` checks `doctorProfiles` for `{ clinicIds: clinicId }`. If referenced, deletion is blocked with `409 CLINIC_IN_USE` so existing doctor-clinic links are never silently broken.
  - When unreferenced, deletion sets `isActive: false` instead of physically removing the document.

## 5. Error Responses

- `400`: `INVALID_OBJECT_ID`, `FIELD_NOT_ALLOWED`, `EMPTY_UPDATE`, `INVALID_NAME`, `INVALID_SLUG`, `INVALID_ADDRESS`, `INVALID_LOCATION`, `INVALID_OPENING_HOURS`, `INVALID_EMAIL`, `INVALID_PHONE`, `INVALID_QUERY_PARAM`.
- `401` / `403`: Missing/invalid auth or non-admin calling admin mutation routes.
- `404`: `DEPARTMENT_NOT_FOUND`, `CLINIC_NOT_FOUND`.
- `409`: `DEPARTMENT_ALREADY_EXISTS`, `CLINIC_ALREADY_EXISTS`, `CLINIC_IN_USE`.

## 6. Test Execution

```bash
JWT_ACCESS_SECRET=test-only-ephemeral-secret-key-at-least-32-bytes npm --prefix server test
```

## 7. Known Limitations

- Public doctor discovery/search endpoints and slot/appointment APIs are out of scope for Part 5.
- Automated tests run against an isolated in-memory fake DB without connecting to production MongoDB.
