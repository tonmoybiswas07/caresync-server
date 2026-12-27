# CareSync SSLCommerz Sandbox Payment Integration

This document covers the SSLCommerz V4 Sandbox payment integration implemented in `server/src/modules/payment/` (Stage 03, Part 9).

Official SSLCommerz documentation: <https://developer.sslcommerz.com/docs>

## 1. Sandbox Environment Variables

Configure in `server/.env` (never expose `SSLCOMMERZ_STORE_PASSWORD` to `client/` or commit `.env`):

| Variable | Required | Default | Description |
| --- | --- | --- | --- |
| `SSLCOMMERZ_STORE_ID` | Yes (for gateway calls) | — | SSLCommerz Sandbox store ID |
| `SSLCOMMERZ_STORE_PASSWORD` | Yes (for gateway calls) | — | SSLCommerz Sandbox store password |
| `SSLCOMMERZ_BASE_URL` | No | `https://sandbox.sslcommerz.com` | Must be `https://sandbox.sslcommerz.com` |
| `CLIENT_URL` | No | `http://localhost:3000` | Frontend origin |
| `SERVER_URL` | No | `http://localhost:<PORT>` | Publicly reachable backend base URL for callbacks/IPN |

## 2. Payment Endpoints (`/api/v1/payments`)

| Method | Path | Access | Description |
| --- | --- | --- | --- |
| `POST` | `/api/v1/payments/initiate` | `patient` | Create pending Payment and initialize SSLCommerz V4 session |
| `POST` | `/api/v1/payments/success` | Gateway callback | Validate `val_id` via Order Validation API and mark paid |
| `POST` | `/api/v1/payments/fail` | Gateway callback | Mark pending Payment & unpaid Appointment as `failed` |
| `POST` | `/api/v1/payments/cancel` | Gateway callback | Mark pending Payment as `failed` (cancellation recorded) |
| `POST` | `/api/v1/payments/ipn` | Gateway IPN | Server-to-server IPN handler (same validation & idempotency) |
| `GET` | `/api/v1/payments/me` | `patient` | Paginated own payment history (`gatewayResponse` excluded) |
| `GET` | `/api/v1/payments/:id` | `patient` (owner) / `admin` | Safe payment details (`gatewayResponse` excluded) |

## 3. Payment Initialization Flow

1. `POST /api/v1/payments/initiate` accepts only `{ appointmentId }`. `amount`, `currency`, `patientId`, and `status` are never read from the client.
2. Verifies the appointment belongs to `request.user.userId`, is not `cancelled`/`completed`, and is not already `paid`.
3. Marks any stale `pending` attempt for the appointment as `failed` (`"Superseded by a newer payment attempt"`).
4. Generates a 23-char `transactionId` (`CS_<20 hex>`) and persists a `pending` `PaymentDocument` with `consultationFee` and `currency: "BDT"`.
5. Sends an `application/x-www-form-urlencoded` POST to `https://sandbox.sslcommerz.com/gwprocess/v4/api.php` (`product_profile: "non-physical-goods"`, `product_category: "Healthcare"`, `shipping_method: "NO"`).
6. Validates `status === "SUCCESS"` and confirms `GatewayPageURL` uses `https://` on `sandbox.sslcommerz.com`. On failure, marks the pending payment `failed` and returns `502`.

## 4. Server-Side Order Validation & Risk Policy

`POST /success` and `POST /ipn` never trust callback fields alone. Both call:
`GET https://sandbox.sslcommerz.com/validator/api/validationserverAPI.php?val_id=...&store_id=...&store_passwd=...&format=json`

Checks enforced before marking paid:
- `status` is `"VALID"` or `"VALIDATED"`.
- `tran_id` matches `payment.transactionId`.
- `Math.round(validated.amount * 100) === Math.round(payment.amount * 100)`.
- `currency` matches `payment.currency` (`BDT`).
- `store_id` (when returned) matches `SSLCOMMERZ_STORE_ID`.
- **Risk handling (`risk_level === "1"`):** Because `PaymentDocument.status` only defines `"pending" | "paid" | "failed" | "refunded"`, risky payments are **not** marked paid; they remain `status: "pending"` (with `Appointment.paymentStatus: "unpaid"` and `failureReason` noting manual review).

## 5. Synchronization & Idempotency

- Inside `session.withTransaction()`, `Payment` is updated conditionally (`{ _id, status: "pending" }` -> `"paid"`), and `Appointment` is updated conditionally (`{ _id, paymentStatus: { $ne: "paid" } }` -> `paymentStatus: "paid"`, `status: "confirmed"` if `"pending"`).
- Repeated or concurrent `/success` and `/ipn` calls for an already-`paid` payment return `200` (`alreadyProcessed: true`) without duplicating records.
- Previously `failed` or `refunded` payments cannot be revived to `paid`, and `paid` payments cannot be overwritten by `/fail` or `/cancel` (`409 PAYMENT_ALREADY_PAID`).

## 6. Local Development & IPN Setup

- Local `http://localhost:5001` cannot receive external SSLCommerz IPN callbacks unless exposed via a tunnel (e.g., `ngrok`) and set as `SERVER_URL`.
- In the SSLCommerz Sandbox Merchant Panel, configure the IPN URL to `<SERVER_URL>/api/v1/payments/ipn`.

## 7. Test Execution

```bash
JWT_ACCESS_SECRET=test-only-ephemeral-secret-at-least-32-bytes npm --prefix server test
```
