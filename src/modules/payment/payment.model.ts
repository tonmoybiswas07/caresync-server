import { ObjectId, type Collection, type Db } from "mongodb";
import { getDatabase } from "../../config/database.js";
import { containsSensitiveContent } from "../../security/sensitive-content.js";
import { getAppointmentCollection } from "../appointment/appointment.model.js";
import { getUserCollection } from "../user/user.model.js";
import {
  PAYMENT_COLLECTION_NAME,
  PAYMENT_CURRENCY_PATTERN,
  PAYMENT_DEFAULT_CURRENCY,
  PAYMENT_DEFAULT_STATUS,
  PAYMENT_FAILURE_REASON_MAX_LENGTH,
  PAYMENT_GATEWAYS,
  PAYMENT_METHOD_MAX_LENGTH,
  PAYMENT_STATUSES,
  paymentCollectionValidator,
  paymentIndexes,
  type CreatePaymentInput,
  type PaymentDocument,
  type PaymentGatewayResponse,
} from "./payment.schema.js";

export {
  PAYMENT_COLLECTION_NAME,
  PAYMENT_CURRENCY_PATTERN,
  PAYMENT_DEFAULT_CURRENCY,
  PAYMENT_DEFAULT_STATUS,
  PAYMENT_FAILURE_REASON_MAX_LENGTH,
  PAYMENT_GATEWAYS,
  PAYMENT_METHOD_MAX_LENGTH,
  PAYMENT_STATUSES,
  paymentCollectionValidator,
  paymentIndexes,
} from "./payment.schema.js";
export type {
  CreatePaymentInput,
  PaymentDocument,
  PaymentGateway,
  PaymentGatewayResponse,
  PaymentStatus,
} from "./payment.schema.js";

const NAMESPACE_EXISTS_ERROR_CODE = 48;
const PAYMENT_CURRENCY_REGEX = new RegExp(PAYMENT_CURRENCY_PATTERN);
const MAX_TRANSACTION_ID_LENGTH = 128;
const MAX_GATEWAY_RESPONSE_DEPTH = 10;
const MAX_GATEWAY_RESPONSE_NODES = 1000;
const MAX_GATEWAY_RESPONSE_KEY_LENGTH = 128;
const UNSAFE_GATEWAY_RESPONSE_KEYS = new Set(["__proto__", "constructor", "prototype"]);

export const PAYMENT_VALIDATION_ERROR_CODES = [
  "INVALID_APPOINTMENT_ID",
  "INVALID_PATIENT_ID",
  "INVALID_TRANSACTION_ID",
  "INVALID_GATEWAY",
  "INVALID_GATEWAY_TRANSACTION_ID",
  "INVALID_AMOUNT",
  "INVALID_CURRENCY",
  "INVALID_STATUS",
  "INVALID_GATEWAY_RESPONSE",
  "INVALID_TEXT",
  "SENSITIVE_CONTENT",
  "INVALID_PAID_AT",
  "INVALID_REFUNDED_AT",
  "PATIENT_NOT_FOUND",
  "INVALID_PATIENT_ROLE",
  "APPOINTMENT_NOT_FOUND",
  "PATIENT_APPOINTMENT_MISMATCH",
] as const;
export type PaymentValidationErrorCode = (typeof PAYMENT_VALIDATION_ERROR_CODES)[number];

export type PaymentValidationField = keyof CreatePaymentInput;

/** Error thrown when payment input fails validation before reaching MongoDB. */
export class PaymentValidationError extends Error {
  readonly code: PaymentValidationErrorCode;
  readonly field: PaymentValidationField;

  constructor(code: PaymentValidationErrorCode, field: PaymentValidationField, message: string) {
    super(message);
    this.name = "PaymentValidationError";
    this.code = code;
    this.field = field;
  }
}

type PaymentOptionalTextField = "paymentMethod" | "failureReason";

function resolveDatabase(database?: Db): Db {
  const db = database ?? getDatabase();
  if (!db) {
    throw new Error(
      "Database is not connected. Call connectToDatabase() before using the Payment model.",
    );
  }
  return db;
}

function hasMongoErrorCode(error: unknown, code: number): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    typeof error.code === "number" &&
    error.code === code
  );
}

function validateObjectId(value: unknown, field: "appointmentId" | "patientId"): ObjectId {
  if (!(value instanceof ObjectId)) {
    throw new PaymentValidationError(
      field === "appointmentId" ? "INVALID_APPOINTMENT_ID" : "INVALID_PATIENT_ID",
      field,
      `${field} must be a valid MongoDB ObjectId.`,
    );
  }
  return value;
}

function normalizeTransactionId(value: unknown): string {
  if (typeof value !== "string") {
    throw new PaymentValidationError(
      "INVALID_TRANSACTION_ID",
      "transactionId",
      "transactionId must be a non-empty string (max 128 characters).",
    );
  }

  const trimmed = value.trim();
  if (trimmed.length === 0 || trimmed.length > MAX_TRANSACTION_ID_LENGTH) {
    throw new PaymentValidationError(
      "INVALID_TRANSACTION_ID",
      "transactionId",
      "transactionId must be a non-empty string (max 128 characters).",
    );
  }
  return trimmed;
}

function normalizeGatewayTransactionId(value: unknown): string | null {
  if (value === undefined || value === null) {
    return null;
  }
  if (typeof value !== "string") {
    throw new PaymentValidationError(
      "INVALID_GATEWAY_TRANSACTION_ID",
      "gatewayTransactionId",
      "gatewayTransactionId must be a non-empty string (max 128 characters) or null.",
    );
  }

  const trimmed = value.trim();
  if (trimmed.length === 0 || trimmed.length > MAX_TRANSACTION_ID_LENGTH) {
    throw new PaymentValidationError(
      "INVALID_GATEWAY_TRANSACTION_ID",
      "gatewayTransactionId",
      "gatewayTransactionId must be a non-empty string (max 128 characters) or null.",
    );
  }
  return trimmed;
}

function validateAmount(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
    throw new PaymentValidationError(
      "INVALID_AMOUNT",
      "amount",
      "amount must be a positive number.",
    );
  }
  return value;
}

function normalizeCurrency(value: unknown): string {
  if (value === undefined) {
    return PAYMENT_DEFAULT_CURRENCY;
  }
  if (typeof value !== "string") {
    throw new PaymentValidationError(
      "INVALID_CURRENCY",
      "currency",
      "currency must be a three-letter ISO 4217 currency code (for example BDT).",
    );
  }

  const normalized = value.trim().toUpperCase();
  if (!PAYMENT_CURRENCY_REGEX.test(normalized)) {
    throw new PaymentValidationError(
      "INVALID_CURRENCY",
      "currency",
      "currency must be a three-letter ISO 4217 currency code (for example BDT).",
    );
  }
  return normalized;
}

function normalizeOptionalText(
  value: unknown,
  field: PaymentOptionalTextField,
  maxLength: number,
): string | null {
  if (value === undefined || value === null) {
    return null;
  }
  if (typeof value !== "string") {
    throw new PaymentValidationError(
      "INVALID_TEXT",
      field,
      `${field} must be a string or null (max ${maxLength} characters).`,
    );
  }

  const trimmed = value.trim();
  if (trimmed.length === 0) {
    return null;
  }
  if (trimmed.length > maxLength) {
    throw new PaymentValidationError(
      "INVALID_TEXT",
      field,
      `${field} must be a string or null (max ${maxLength} characters).`,
    );
  }
  if (containsSensitiveContent(trimmed)) {
    throw new PaymentValidationError(
      "SENSITIVE_CONTENT",
      field,
      `${field} must not contain payment card numbers, credentials, tokens or private keys.`,
    );
  }
  return trimmed;
}

function normalizeOptionalDate(value: unknown, field: "paidAt" | "refundedAt"): Date | null {
  if (value === undefined || value === null) {
    return null;
  }
  if (!(value instanceof Date) || Number.isNaN(value.getTime())) {
    throw new PaymentValidationError(
      field === "paidAt" ? "INVALID_PAID_AT" : "INVALID_REFUNDED_AT",
      field,
      `${field} must be a valid Date or null.`,
    );
  }
  return new Date(value.getTime());
}

async function validatePaymentRelationships(
  database: Db,
  appointmentId: ObjectId,
  patientId: ObjectId,
): Promise<void> {
  const patient = await getUserCollection(database).findOne(
    { _id: patientId },
    { projection: { _id: 1, role: 1 } },
  );
  if (!patient) {
    throw new PaymentValidationError(
      "PATIENT_NOT_FOUND",
      "patientId",
      "patientId does not reference an existing User.",
    );
  }
  if (patient.role !== "patient") {
    throw new PaymentValidationError(
      "INVALID_PATIENT_ROLE",
      "patientId",
      "patientId must reference a User with the patient role.",
    );
  }

  const appointment = await getAppointmentCollection(database).findOne(
    { _id: appointmentId },
    { projection: { _id: 1, patientId: 1 } },
  );
  if (!appointment) {
    throw new PaymentValidationError(
      "APPOINTMENT_NOT_FOUND",
      "appointmentId",
      "appointmentId does not reference an existing Appointment.",
    );
  }
  if (!appointment.patientId.equals(patientId)) {
    throw new PaymentValidationError(
      "PATIENT_APPOINTMENT_MISMATCH",
      "patientId",
      "patientId must match the referenced appointment's patient.",
    );
  }
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function isSensitiveGatewayKey(key: string): boolean {
  const normalized = key.toLowerCase().replace(/[^a-z0-9]/g, "");
  return (
    normalized.includes("card") ||
    normalized.includes("cvv") ||
    normalized.includes("cvc") ||
    normalized.includes("ccv") ||
    normalized.includes("cryptogram") ||
    normalized.includes("securitycode") ||
    normalized.includes("otp") ||
    normalized.includes("expiry") ||
    normalized.includes("expiration") ||
    normalized.includes("expdate") ||
    normalized.includes("expmonth") ||
    normalized.includes("expyear") ||
    normalized === "exp" ||
    normalized.includes("password") ||
    normalized.includes("passwd") ||
    normalized === "pwd" ||
    normalized.endsWith("pwd") ||
    normalized.includes("passcode") ||
    normalized.includes("secret") ||
    normalized.includes("privatekey") ||
    normalized.includes("apikey") ||
    normalized.includes("accesskey") ||
    normalized.includes("token") ||
    normalized.includes("authorization") ||
    normalized.includes("authheader") ||
    normalized.includes("cookie") ||
    normalized.includes("credential") ||
    normalized === "pin" ||
    normalized.endsWith("pin") ||
    normalized === "pan" ||
    normalized.endsWith("pan") ||
    normalized === "number" ||
    normalized.includes("accountnumber") ||
    normalized.includes("routingnumber") ||
    normalized.includes("iban")
  );
}

interface GatewaySanitizeContext {
  activeContainers: WeakSet<object>;
  nodes: number;
}

function invalidGatewayResponse(message: string): PaymentValidationError {
  return new PaymentValidationError(
    "INVALID_GATEWAY_RESPONSE",
    "gatewayResponse",
    message,
  );
}

function countGatewayNode(context: GatewaySanitizeContext): void {
  context.nodes += 1;
  if (context.nodes > MAX_GATEWAY_RESPONSE_NODES) {
    throw invalidGatewayResponse(
      `gatewayResponse must contain at most ${MAX_GATEWAY_RESPONSE_NODES} values.`,
    );
  }
}

function sanitizeGatewayValue(
  value: unknown,
  context: GatewaySanitizeContext,
  depth: number,
): unknown {
  countGatewayNode(context);

  if (
    value === null ||
    typeof value === "boolean" ||
    value instanceof ObjectId
  ) {
    return value;
  }
  if (typeof value === "string") {
    if (containsSensitiveContent(value)) {
      throw invalidGatewayResponse(
        "gatewayResponse must not contain payment card numbers, credentials, tokens or private keys.",
      );
    }
    return value;
  }
  if (typeof value === "number") {
    if (!Number.isFinite(value)) {
      throw invalidGatewayResponse(
        "gatewayResponse must contain only finite numbers.",
      );
    }
    return value;
  }
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) {
      throw invalidGatewayResponse(
        "gatewayResponse must not contain invalid dates.",
      );
    }
    return new Date(value.getTime());
  }
  if (Array.isArray(value)) {
    if (depth > MAX_GATEWAY_RESPONSE_DEPTH) {
      throw invalidGatewayResponse(
        `gatewayResponse must not be nested more than ${MAX_GATEWAY_RESPONSE_DEPTH} levels deep.`,
      );
    }
    if (context.activeContainers.has(value)) {
      throw invalidGatewayResponse("gatewayResponse must not contain circular references.");
    }
    context.activeContainers.add(value);
    try {
      return value.map((item) => sanitizeGatewayValue(item, context, depth + 1));
    } finally {
      context.activeContainers.delete(value);
    }
  }
  if (isPlainRecord(value)) {
    return sanitizeGatewayObject(value, context, depth);
  }
  throw invalidGatewayResponse(
    "gatewayResponse must contain only plain objects, arrays, dates and primitive values.",
  );
}

/**
 * Recursively drops card data, credentials, tokens and unsafe keys so raw
 * gateway payloads cannot accidentally persist sensitive payment details.
 * Sensitive string values under generic keys, circular references, excessive
 * depth and very large payloads are rejected instead of being stored.
 */
function sanitizeGatewayObject(
  value: Record<string, unknown>,
  context: GatewaySanitizeContext,
  depth: number,
): PaymentGatewayResponse {
  if (depth > MAX_GATEWAY_RESPONSE_DEPTH) {
    throw invalidGatewayResponse(
      `gatewayResponse must not be nested more than ${MAX_GATEWAY_RESPONSE_DEPTH} levels deep.`,
    );
  }
  if (context.activeContainers.has(value)) {
    throw invalidGatewayResponse("gatewayResponse must not contain circular references.");
  }
  context.activeContainers.add(value);
  try {
    const entries: Array<[string, unknown]> = [];
    for (const [key, nestedValue] of Object.entries(value)) {
      if (
        nestedValue === undefined ||
        UNSAFE_GATEWAY_RESPONSE_KEYS.has(key) ||
        isSensitiveGatewayKey(key)
      ) {
        continue;
      }
      if (key.length === 0 || key.length > MAX_GATEWAY_RESPONSE_KEY_LENGTH) {
        throw invalidGatewayResponse(
          `gatewayResponse keys must be between 1 and ${MAX_GATEWAY_RESPONSE_KEY_LENGTH} characters.`,
        );
      }
      entries.push([key, sanitizeGatewayValue(nestedValue, context, depth + 1)]);
    }
    return Object.fromEntries(entries);
  } finally {
    context.activeContainers.delete(value);
  }
}

function normalizeGatewayResponse(value: unknown): PaymentGatewayResponse | null {
  if (value === undefined || value === null) {
    return null;
  }
  if (!isPlainRecord(value)) {
    throw invalidGatewayResponse("gatewayResponse must be a plain object or null.");
  }
  const context: GatewaySanitizeContext = {
    activeContainers: new WeakSet<object>(),
    nodes: 0,
  };
  countGatewayNode(context);
  return sanitizeGatewayObject(value, context, 0);
}

async function ensurePaymentCollection(database: Db): Promise<void> {
  const collectionExists = await database
    .listCollections({ name: PAYMENT_COLLECTION_NAME }, { nameOnly: true })
    .hasNext();

  if (collectionExists) {
    return;
  }

  try {
    await database.createCollection<PaymentDocument>(PAYMENT_COLLECTION_NAME, {
      validator: paymentCollectionValidator,
      validationLevel: "strict",
      validationAction: "error",
    });
  } catch (error) {
    // Another process may have created the collection between the check and createCollection().
    if (!hasMongoErrorCode(error, NAMESPACE_EXISTS_ERROR_CODE)) {
      throw error;
    }
  }
}

export function getPaymentCollection(database?: Db): Collection<PaymentDocument> {
  return resolveDatabase(database).collection<PaymentDocument>(PAYMENT_COLLECTION_NAME);
}

/**
 * Creates the payments collection with its JSON Schema validator (if missing)
 * and ensures the model's indexes exist. Safe to call on every startup.
 */
export async function initializePaymentModel(database?: Db): Promise<Collection<PaymentDocument>> {
  const db = resolveDatabase(database);
  await ensurePaymentCollection(db);

  const collection = getPaymentCollection(db);
  await collection.createIndexes(paymentIndexes);
  return collection;
}

/**
 * Inserts a new payment after validating references, transaction identifiers,
 * gateway, amount, currency, status and optional tracking fields. The patient
 * must be an existing patient User and must own the referenced existing
 * Appointment. Currency defaults to BDT and status defaults to pending. A
 * duplicate transactionId is rejected by the unique transactionId_1 index
 * (MongoDB error code 11000). Sensitive keys in gatewayResponse are removed
 * recursively before insertion. Sensitive string values under generic keys,
 * circular references, excessive nesting and oversized payloads are rejected.
 */
export async function createPayment(
  input: CreatePaymentInput,
  database?: Db,
): Promise<PaymentDocument> {
  const db = resolveDatabase(database);

  const appointmentId = validateObjectId(input.appointmentId, "appointmentId");
  const patientId = validateObjectId(input.patientId, "patientId");
  const transactionId = normalizeTransactionId(input.transactionId);

  if (!PAYMENT_GATEWAYS.includes(input.gateway)) {
    throw new PaymentValidationError(
      "INVALID_GATEWAY",
      "gateway",
      `gateway must be one of: ${PAYMENT_GATEWAYS.join(", ")}.`,
    );
  }

  const gatewayTransactionId = normalizeGatewayTransactionId(input.gatewayTransactionId);
  const amount = validateAmount(input.amount);
  const currency = normalizeCurrency(input.currency);

  const status = input.status === undefined ? PAYMENT_DEFAULT_STATUS : input.status;
  if (!PAYMENT_STATUSES.includes(status)) {
    throw new PaymentValidationError(
      "INVALID_STATUS",
      "status",
      `status must be one of: ${PAYMENT_STATUSES.join(", ")}.`,
    );
  }

  const paymentMethod = normalizeOptionalText(
    input.paymentMethod,
    "paymentMethod",
    PAYMENT_METHOD_MAX_LENGTH,
  );
  const gatewayResponse = normalizeGatewayResponse(input.gatewayResponse);
  const paidAt = normalizeOptionalDate(input.paidAt, "paidAt");
  const refundedAt = normalizeOptionalDate(input.refundedAt, "refundedAt");
  const failureReason = normalizeOptionalText(
    input.failureReason,
    "failureReason",
    PAYMENT_FAILURE_REASON_MAX_LENGTH,
  );

  await validatePaymentRelationships(db, appointmentId, patientId);

  const now = new Date();
  const payment: PaymentDocument = {
    _id: new ObjectId(),
    appointmentId,
    patientId,
    transactionId,
    gateway: input.gateway,
    gatewayTransactionId,
    amount,
    currency,
    status,
    paymentMethod,
    gatewayResponse,
    paidAt,
    refundedAt,
    failureReason,
    createdAt: now,
    updatedAt: now,
  };

  await getPaymentCollection(db).insertOne(payment);
  return payment;
}
