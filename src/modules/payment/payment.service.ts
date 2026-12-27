import { randomBytes } from "node:crypto";
import type { ClientSession, Db, MongoClient, ObjectId } from "mongodb";
import { getDatabase, getMongoClient } from "../../config/database.js";
import { env } from "../../config/env.js";
import { ApiError } from "../../utils/api-error.js";
import { getAppointmentCollection } from "../appointment/appointment.model.js";
import { emitNotificationSafely } from "../notification/notification.service.js";
import { getUserCollection } from "../user/user.model.js";
import type { UserRole } from "../user/user.schema.js";
import {
  createSslCommerzGatewayClient,
  type SslCommerzConfig,
  type SslCommerzGatewayClient,
} from "./payment.gateway.js";
import { createPayment, getPaymentCollection } from "./payment.model.js";
import type { PaymentDocument, PaymentGateway, PaymentStatus } from "./payment.schema.js";
import type { ListPaymentsQuery, SslCommerzCallbackPayload } from "./payment.validation.js";

export interface PaymentServiceDependencies {
  database?: Db;
  client?: MongoClient;
  gatewayClient?: SslCommerzGatewayClient;
  sslcommerzConfig?: Partial<SslCommerzConfig>;
  now?: () => Date;
}

export interface SafePayment {
  id: string;
  appointmentId: string;
  patientId: string;
  transactionId: string;
  gateway: PaymentGateway;
  gatewayTransactionId: string | null;
  amount: number;
  currency: string;
  status: PaymentStatus;
  paymentMethod: string | null;
  paidAt: Date | null;
  refundedAt: Date | null;
  failureReason: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface InitiatePaymentResult {
  paymentId: string;
  transactionId: string;
  gatewayPageUrl: string;
}

export interface PaginatedPaymentsResult {
  payments: SafePayment[];
  meta: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
}

export interface PaymentVerificationOutcome {
  payment: SafePayment;
  heldForReview: boolean;
  alreadyProcessed: boolean;
}

const VALID_SSLCOMMERZ_STATUSES = new Set(["VALID", "VALIDATED"]);

function resolveDb(database?: Db): Db {
  const db = database ?? getDatabase();
  if (!db) {
    throw new Error(
      "Database is not connected. Call connectToDatabase() before using the Payment service.",
    );
  }
  return db;
}

function resolveClient(client?: MongoClient): MongoClient {
  const resolved = client ?? getMongoClient();
  if (!resolved) {
    throw ApiError.internal(
      "MongoDB client transaction support is unavailable for payment operations",
    );
  }
  return resolved;
}

function resolveGateway(deps: PaymentServiceDependencies): SslCommerzGatewayClient {
  return deps.gatewayClient ?? createSslCommerzGatewayClient(deps.sslcommerzConfig);
}

async function runInTransaction<TResult>(
  deps: PaymentServiceDependencies,
  work: (session: ClientSession) => Promise<TResult>,
): Promise<TResult> {
  const client = resolveClient(deps.client);
  const session = client.startSession();
  try {
    let result!: TResult;
    await session.withTransaction(async () => {
      result = await work(session);
    });
    return result;
  } finally {
    await session.endSession();
  }
}

function amountsMatch(a: number, b: number): boolean {
  return Math.round(a * 100) === Math.round(b * 100);
}

function generateTransactionId(): string {
  // 23 chars, safely within SSLCommerz's 30-char tran_id limit and Payment's 128-char limit.
  return `CS_${randomBytes(10).toString("hex")}`;
}

/**
 * Explicit allow-list projection that excludes raw `gatewayResponse` and any credentials.
 */
export function toSafePayment(doc: PaymentDocument): SafePayment {
  return {
    id: doc._id.toHexString(),
    appointmentId: doc.appointmentId.toHexString(),
    patientId: doc.patientId.toHexString(),
    transactionId: doc.transactionId,
    gateway: doc.gateway,
    gatewayTransactionId: doc.gatewayTransactionId ?? null,
    amount: doc.amount,
    currency: doc.currency,
    status: doc.status,
    paymentMethod: doc.paymentMethod ?? null,
    paidAt: doc.paidAt ?? null,
    refundedAt: doc.refundedAt ?? null,
    failureReason: doc.failureReason ?? null,
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
  };
}

export async function initiateSslCommerzPayment(
  patientId: ObjectId,
  appointmentId: ObjectId,
  deps: PaymentServiceDependencies = {},
): Promise<InitiatePaymentResult> {
  const db = resolveDb(deps.database);
  const now = (deps.now ?? (() => new Date()))();

  const appointment = await getAppointmentCollection(db).findOne({ _id: appointmentId });
  if (!appointment) {
    throw ApiError.notFound("Appointment not found", [
      { field: "appointmentId", code: "APPOINTMENT_NOT_FOUND", message: "Appointment not found" },
    ]);
  }
  if (!appointment.patientId.equals(patientId)) {
    throw ApiError.forbidden("You can only pay for your own appointments");
  }
  if (appointment.status === "cancelled" || appointment.status === "completed") {
    throw ApiError.conflict(`Cannot initiate payment for a ${appointment.status} appointment`, [
      {
        code: "APPOINTMENT_NOT_PAYABLE",
        message: `Appointment is ${appointment.status} and cannot be paid`,
      },
    ]);
  }
  if (appointment.paymentStatus === "paid") {
    throw ApiError.conflict("Appointment is already paid", [
      { code: "ALREADY_PAID", message: "This appointment has already been paid" },
    ]);
  }

  const payments = getPaymentCollection(db);
  const existingPaid = await payments.findOne(
    { appointmentId, status: "paid" },
    { projection: { _id: 1 } },
  );
  if (existingPaid) {
    throw ApiError.conflict("Appointment already has a verified payment", [
      { code: "ALREADY_PAID", message: "This appointment has already been paid" },
    ]);
  }

  const patient = await getUserCollection(db).findOne(
    { _id: patientId },
    { projection: { _id: 1, name: 1, email: 1 } },
  );
  if (!patient) {
    throw ApiError.notFound("Patient user not found");
  }

  // Mark any prior abandoned pending attempts for this appointment as failed so
  // only one active pending payment attempt exists at a time.
  await payments.findOneAndUpdate(
    { appointmentId, status: "pending" },
    {
      $set: {
        status: "failed",
        failureReason: "Superseded by a newer payment attempt",
        updatedAt: now,
      },
    },
  );

  const transactionId = generateTransactionId();
  const payment = await createPayment(
    {
      appointmentId,
      patientId,
      transactionId,
      gateway: "sslcommerz",
      amount: appointment.consultationFee,
      currency: "BDT",
      status: "pending",
    },
    db,
  );

  const gateway = resolveGateway(deps);
  let sessionResult;
  try {
    sessionResult = await gateway.createSession({
      tranId: transactionId,
      amount: payment.amount,
      currency: payment.currency,
      customerName: patient.name,
      customerEmail: patient.email,
      productName: `CareSync Consultation (${appointment.consultationMode})`,
    });
  } catch (error) {
    await payments.findOneAndUpdate(
      { _id: payment._id, status: "pending" },
      {
        $set: {
          status: "failed",
          failureReason: "Gateway session initialization failed",
          updatedAt: new Date(),
        },
      },
    );
    throw error;
  }

  await payments.findOneAndUpdate(
    { _id: payment._id, status: "pending" },
    {
      $set: {
        gatewayResponse: {
          sessionKey: sessionResult.sessionKey,
          status: sessionResult.status,
        },
        updatedAt: new Date(),
      },
    },
  );

  return {
    paymentId: payment._id.toHexString(),
    transactionId: payment.transactionId,
    gatewayPageUrl: sessionResult.gatewayPageUrl,
  };
}

export async function verifySslCommerzPayment(
  callback: SslCommerzCallbackPayload,
  deps: PaymentServiceDependencies = {},
): Promise<PaymentVerificationOutcome> {
  const db = resolveDb(deps.database);
  const now = (deps.now ?? (() => new Date()))();
  const payments = getPaymentCollection(db);

  const payment = await payments.findOne({ transactionId: callback.tranId });
  if (!payment) {
    throw ApiError.notFound("Payment record not found", [
      { field: "tran_id", code: "PAYMENT_NOT_FOUND", message: "Payment record not found" },
    ]);
  }

  if (payment.status === "paid") {
    return {
      payment: toSafePayment(payment),
      heldForReview: false,
      alreadyProcessed: true,
    };
  }

  if (payment.status === "failed" || payment.status === "refunded") {
    throw ApiError.conflict(`Cannot complete a ${payment.status} payment attempt`, [
      {
        code: "INVALID_PAYMENT_STATE",
        message: `Payment attempt is already ${payment.status}`,
      },
    ]);
  }

  const valId = callback.valId;
  if (!valId) {
    throw ApiError.badRequest("val_id is required for payment verification");
  }

  const gateway = resolveGateway(deps);
  const validated = await gateway.validateTransaction(valId);

  if (!VALID_SSLCOMMERZ_STATUSES.has(validated.status)) {
    throw ApiError.badRequest("Payment was not validated as successful by SSLCommerz", [
      { code: "GATEWAY_VALIDATION_FAILED", message: `Gateway status: ${validated.status}` },
    ]);
  }
  if (validated.tranId !== payment.transactionId) {
    throw ApiError.badRequest("Transaction ID mismatch during gateway validation", [
      { code: "TRANSACTION_ID_MISMATCH", message: "tran_id does not match payment record" },
    ]);
  }
  if (!amountsMatch(validated.amount, payment.amount)) {
    throw ApiError.badRequest("Payment amount mismatch during gateway validation", [
      { code: "AMOUNT_MISMATCH", message: "Validated amount does not match expected fee" },
    ]);
  }
  if (validated.currency !== payment.currency) {
    throw ApiError.badRequest("Payment currency mismatch during gateway validation", [
      { code: "CURRENCY_MISMATCH", message: "Validated currency does not match expected currency" },
    ]);
  }

  const expectedStoreId = deps.sslcommerzConfig?.storeId ?? env.sslcommerzStoreId;
  if (validated.storeId && expectedStoreId && validated.storeId !== expectedStoreId) {
    throw ApiError.badRequest("Merchant store ID mismatch during gateway validation", [
      { code: "STORE_ID_MISMATCH", message: "Gateway store_id does not match merchant configuration" },
    ]);
  }

  // Risk level "1" indicates a risky transaction: hold in pending state without marking paid.
  if (validated.riskLevel === "1") {
    const held = await payments.findOneAndUpdate(
      { _id: payment._id, status: "pending" },
      {
        $set: {
          gatewayTransactionId: validated.valId,
          gatewayResponse: {
            status: validated.status,
            bankTranId: validated.bankTranId,
            riskLevel: validated.riskLevel,
            riskTitle: validated.riskTitle,
            heldForReview: true,
          },
          failureReason: "Payment flagged as risky by gateway; held for manual review",
          updatedAt: now,
        },
      },
      { returnDocument: "after" },
    );
    return {
      payment: toSafePayment(held ?? payment),
      heldForReview: true,
      alreadyProcessed: false,
    };
  }

  const outcome = await runInTransaction(deps, async (session) => {
    const updatedPayment = await payments.findOneAndUpdate(
      { _id: payment._id, status: "pending" },
      {
        $set: {
          status: "paid",
          gatewayTransactionId: validated.valId,
          paymentMethod: validated.cardType,
          gatewayResponse: {
            status: validated.status,
            bankTranId: validated.bankTranId,
            riskLevel: validated.riskLevel,
          },
          paidAt: now,
          failureReason: null,
          updatedAt: now,
        },
      },
      { returnDocument: "after", session },
    );

    if (!updatedPayment) {
      const latest = await payments.findOne({ _id: payment._id }, { session });
      if (latest && latest.status === "paid") {
        return {
          payment: toSafePayment(latest),
          heldForReview: false,
          alreadyProcessed: true,
        };
      }
      throw ApiError.conflict("Payment state changed concurrently", [
        { code: "INVALID_PAYMENT_STATE", message: "Payment is no longer pending" },
      ]);
    }

    const appointments = getAppointmentCollection(db);
    const appt = await appointments.findOne(
      { _id: payment.appointmentId },
      { projection: { _id: 1, status: 1, paymentStatus: 1 }, session },
    );
    if (appt && appt.paymentStatus !== "paid") {
      await appointments.findOneAndUpdate(
        { _id: payment.appointmentId, paymentStatus: { $ne: "paid" } },
        {
          $set: {
            paymentStatus: "paid",
            status: appt.status === "pending" ? "confirmed" : appt.status,
            updatedAt: now,
          },
        },
        { session },
      );
    }

    return {
      payment: toSafePayment(updatedPayment),
      heldForReview: false,
      alreadyProcessed: false,
    };
  });

  if (!outcome.alreadyProcessed && !outcome.heldForReview) {
    await emitNotificationSafely(
      {
        recipientId: payment.patientId,
        type: "payment_success",
        title: "Payment Verified",
        message: `Your payment of ${payment.amount} ${payment.currency} has been verified successfully.`,
        relatedId: payment._id,
        relatedModel: "Payment",
        actionUrl: `/appointments/${payment.appointmentId.toHexString()}`,
      },
      db,
    );
  }

  return outcome;
}

export async function handleSslCommerzFailureOrCancel(
  callback: SslCommerzCallbackPayload,
  kind: "failed" | "cancelled",
  deps: PaymentServiceDependencies = {},
): Promise<{ payment: SafePayment; alreadyProcessed: boolean }> {
  const db = resolveDb(deps.database);
  const now = (deps.now ?? (() => new Date()))();
  const payments = getPaymentCollection(db);

  const payment = await payments.findOne({ transactionId: callback.tranId });
  if (!payment) {
    throw ApiError.notFound("Payment record not found", [
      { field: "tran_id", code: "PAYMENT_NOT_FOUND", message: "Payment record not found" },
    ]);
  }

  if (payment.status === "paid") {
    throw ApiError.conflict("Verified paid payment cannot be overwritten by failure/cancel callback", [
      { code: "PAYMENT_ALREADY_PAID", message: "Payment is already verified as paid" },
    ]);
  }

  if (payment.status === "failed") {
    return { payment: toSafePayment(payment), alreadyProcessed: true };
  }

  const reason =
    callback.error ??
    (kind === "cancelled"
      ? "Payment cancelled by user at SSLCommerz checkout"
      : "Payment failed at SSLCommerz gateway");

  const outcome = await runInTransaction(deps, async (session) => {
    const updated = await payments.findOneAndUpdate(
      { _id: payment._id, status: "pending" },
      {
        $set: {
          status: "failed",
          failureReason: reason,
          gatewayResponse: {
            callbackStatus: callback.status ?? kind.toUpperCase(),
          },
          updatedAt: now,
        },
      },
      { returnDocument: "after", session },
    );

    if (!updated) {
      const latest = await payments.findOne({ _id: payment._id }, { session });
      if (latest && latest.status === "paid") {
        throw ApiError.conflict("Payment is already verified as paid", [
          { code: "PAYMENT_ALREADY_PAID", message: "Payment is already verified as paid" },
        ]);
      }
      return {
        payment: toSafePayment(latest ?? payment),
        alreadyProcessed: true,
      };
    }

    if (kind === "failed") {
      await getAppointmentCollection(db).findOneAndUpdate(
        { _id: payment.appointmentId, paymentStatus: "unpaid" },
        { $set: { paymentStatus: "failed", updatedAt: now } },
        { session },
      );
    }

    return { payment: toSafePayment(updated), alreadyProcessed: false };
  });

  if (kind === "failed" && !outcome.alreadyProcessed) {
    await emitNotificationSafely(
      {
        recipientId: payment.patientId,
        type: "payment_failed",
        title: "Payment Failed",
        message: `Your payment of ${payment.amount} ${payment.currency} could not be completed.`,
        relatedId: payment._id,
        relatedModel: "Payment",
        actionUrl: `/appointments/${payment.appointmentId.toHexString()}`,
      },
      db,
    );
  }

  return outcome;
}

export async function listMyPayments(
  patientId: ObjectId,
  query: ListPaymentsQuery,
  deps: PaymentServiceDependencies = {},
): Promise<PaginatedPaymentsResult> {
  const db = resolveDb(deps.database);
  const collection = getPaymentCollection(db);
  const filter = { patientId };
  const skip = (query.page - 1) * query.limit;

  const [total, docs] = await Promise.all([
    collection.countDocuments(filter),
    collection
      .find(filter, { projection: { gatewayResponse: 0 } })
      .sort({ createdAt: -1, _id: -1 })
      .skip(skip)
      .limit(query.limit)
      .toArray(),
  ]);

  return {
    payments: docs.map(toSafePayment),
    meta: {
      page: query.page,
      limit: query.limit,
      total,
      totalPages: total === 0 ? 0 : Math.ceil(total / query.limit),
    },
  };
}

export async function getPaymentByIdForActor(
  paymentId: ObjectId,
  actor: { userId: ObjectId; role: UserRole },
  deps: PaymentServiceDependencies = {},
): Promise<SafePayment> {
  const db = resolveDb(deps.database);
  const payment = await getPaymentCollection(db).findOne(
    { _id: paymentId },
    { projection: { gatewayResponse: 0 } },
  );
  if (!payment) {
    throw ApiError.notFound("Payment not found", [
      { field: "id", code: "PAYMENT_NOT_FOUND", message: "Payment not found" },
    ]);
  }
  if (actor.role !== "admin" && !payment.patientId.equals(actor.userId)) {
    throw ApiError.forbidden("You do not have permission to view this payment");
  }
  return toSafePayment(payment);
}
