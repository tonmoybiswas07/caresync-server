# CareSync Doctor Search, Filtering & Pagination APIs

This document covers the public `/api/v1/doctors` endpoints implemented in `server/src/modules/doctor/` (Stage 03, Part 6).

## 1. Endpoints

| Method | Path | Access | Description |
| --- | --- | --- | --- |
| `GET` | `/api/v1/doctors` | Public | Search, filter, sort, and paginate publicly visible doctors |
| `GET` | `/api/v1/doctors/:id` | Public | Retrieve safe public details for a single approved, active doctor |

## 2. Public Visibility Rules

A doctor appears in public responses **only** when:
1. `doctorProfiles.verificationStatus === "approved"`.
2. The linked `User` (`doctorProfiles.userId` → `users._id`) has `status === "active"`.
3. Only active clinics (`clinics.isActive === true`) are included in `clinics[]`.

Private/internal fields (`passwordHash`, `email`, `licenseNumber`, `licenseDocuments`) are never projected or returned.

## 3. Query Parameters (`GET /api/v1/doctors`)

| Parameter | Type | Default | Rules |
| --- | --- | --- | --- |
| `search` | `string` | — | Max `100` chars; regex-escaped; matches `user.name`, `professionalTitle`, `specialization` |
| `specialization` | `string` | — | Max `120` chars; regex-escaped case-insensitive match |
| `clinicId` | `ObjectId` | — | 24-hex ObjectId; inactive/nonexistent clinics return empty results safely |
| `minFee` / `maxFee` | `number` | — | Finite `>= 0`; `minFee <= maxFee` |
| `minExperience` / `maxExperience` | `number` | — | Finite `0–80`; `minExperience <= maxExperience` |
| `minRating` | `number` | — | Finite `0–5` |
| `available` | `boolean` | — | `"true"` or `"false"` |
| `sortBy` | `enum` | `rating` | `rating`, `experience`, `fee`, `name` |
| `order` | `enum` | `desc` (`asc` for `fee`/`name`) | `asc` or `desc` |
| `page` | `integer` | `1` | `>= 1` |
| `limit` | `integer` | `10` | `1–50` |

### Pagination Response Shape

`data` and `meta` include: `results`, `currentPage`, `limit`, `totalResults`, `totalPages`, `hasNextPage`, `hasPreviousPage`.

## 4. MongoDB Aggregation & Optimization Decisions

- **Early `$match`:** Filters `verificationStatus: "approved"`, `isAvailable`, `specialization`, `clinicIds`, `consultationFee`, `experienceYears`, and `averageRating` on `doctorProfiles` before any `$lookup`.
- **Single-query `$facet` pagination:** Computes `totalResults` and the paginated `results` slice (`$sort`, `$skip`, `$limit`) from the same filtered stream.
- **Zero N+1 clinic joins:** `$lookup` on `clinics` runs **after** `$skip` and `$limit` inside the `$facet.results` branch (at most `50` documents).
- **Deterministic sorting:** Always appends `_id: 1` as a secondary tie-breaker so pagination never duplicates or skips records when primary sort values match.
- **Indexes used on `doctorProfiles`:**
  - `verificationStatus_1_averageRating_-1__id_1` (**Added in Part 6** — ESR: equality on `verificationStatus`, sort on `averageRating` + `_id`).
  - `isAvailable_1_verificationStatus_1_specialization_1` (existing).
  - `clinicIds_1` (existing multikey index).
  - `specialization_1`, `verificationStatus_1`, `userId_1` (existing).

## 5. Schema Limitations

- `DoctorProfile` has **no** `departmentId` field; specialty is modeled as `specialization: string`. Therefore, there is no `department` foreign-key filter—use `specialization` instead.

## 6. Test Execution

```bash
JWT_ACCESS_SECRET=test-only-ephemeral-secret-key-at-least-32-bytes npm --prefix server test
```
