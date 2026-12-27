import type { Document, IndexDescription, ObjectId } from "mongodb";

export const PAYMENT_COLLECTION_NAME = "payments";

export const PAYMENT_GATEWAYS = ["sslcommerz", "stripe"] as const;
export type PaymentGateway = (typeof PAYMENT_GATEWAYS)[number];

export const PAYMENT_STATUSES = ["pending", "paid", "failed", "refunded"] as const;
export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];
export const PAYMENT_DEFAULT_STATUS: PaymentStatus = "pending";

export const PAYMENT_DEFAULT_CURRENCY = "BDT";
export const PAYMENT_CURRENCY_PATTERN = "^[A-Z]{3}$";
export const PAYMENT_METHOD_MAX_LENGTH = 100;
export const PAYMENT_FAILURE_REASON_MAX_LENGTH = 1000;

/** Non-sensitive gateway response metadata. Must never contain card data or credentials. */
export type PaymentGatewayResponse = Record<string, unknown>;

export interface PaymentDocument extends Document {
  _id: ObjectId;
  appointmentId: ObjectId;
  patientId: ObjectId;
  transactionId: string;
  gateway: PaymentGateway;
  gatewayTransactionId?: string | null;
  amount: number;
  currency: string;
  status: PaymentStatus;
  paymentMethod?: string | null;
  gatewayResponse?: PaymentGatewayResponse | null;
  paidAt?: Date | null;
  refundedAt?: Date | null;
  failureReason?: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface CreatePaymentInput {
  appointmentId: ObjectId;
  patientId: ObjectId;
  transactionId: string;
  gateway: PaymentGateway;
  gatewayTransactionId?: string | null;
  amount: number;
  currency?: string;
  status?: PaymentStatus;
  paymentMethod?: string | null;
  gatewayResponse?: PaymentGatewayResponse | null;
  paidAt?: Date | null;
  refundedAt?: Date | null;
  failureReason?: string | null;
}

export const paymentCollectionValidator: Document = {
  $jsonSchema: {
    bsonType: "object",
    title: "Payment",
    required: [
      "appointmentId",
      "patientId",
      "transactionId",
      "gateway",
      "amount",
      "currency",
      "status",
      "createdAt",
      "updatedAt",
    ],
    additionalProperties: false,
    properties: {
      _id: { bsonType: "objectId" },
      appointmentId: {
        bsonType: "objectId",
        description: "Reference to the Appointment document (_id in the appointments collection).",
      },
      patientId: {
        bsonType: "objectId",
        description: "Reference to the patient User document (_id in the users collection).",
      },
      transactionId: {
        bsonType: "string",
        minLength: 1,
        maxLength: 128,
        description: "Unique internal transaction identifier for the payment.",
      },
      gateway: {
        bsonType: "string",
        enum: [...PAYMENT_GATEWAYS],
        description: "Payment gateway: sslcommerz or stripe.",
      },
      gatewayTransactionId: {
        bsonType: ["string", "null"],
        minLength: 1,
        maxLength: 128,
        description: "Optional transaction identifier returned by the gateway, or null.",
      },
      amount: {
        bsonType: "number",
        minimum: 0,
        exclusiveMinimum: true,
        description: "Payment amount; must be a positive number.",
      },
      currency: {
        bsonType: "string",
        pattern: PAYMENT_CURRENCY_PATTERN,
        description: "Three-letter uppercase ISO 4217 currency code; defaults to BDT.",
      },
      status: {
        bsonType: "string",
        enum: [...PAYMENT_STATUSES],
        description: "Payment status: pending, paid, failed or refunded.",
      },
      paymentMethod: {
        bsonType: ["string", "null"],
        minLength: 1,
        maxLength: PAYMENT_METHOD_MAX_LENGTH,
        description: "Optional non-sensitive payment method label (for example card or mobile_banking), or null.",
      },
      gatewayResponse: {
        bsonType: ["object", "null"],
        description:
          "Optional non-sensitive gateway response metadata, or null. Card numbers, CVV/CVC, expiry data, tokens and credentials must never be stored; createPayment() strips sensitive keys recursively and rejects sensitive string values, circular references, excessive nesting and oversized payloads.",
      },
      paidAt: {
        bsonType: ["date", "null"],
        description: "Optional timestamp when payment was confirmed as paid, or null.",
      },
      refundedAt: {
        bsonType: ["date", "null"],
        description: "Optional timestamp when payment was refunded, or null.",
      },
      failureReason: {
        bsonType: ["string", "null"],
        minLength: 1,
        maxLength: PAYMENT_FAILURE_REASON_MAX_LENGTH,
        description: `Optional non-sensitive reason for payment failure (max ${PAYMENT_FAILURE_REASON_MAX_LENGTH} characters), or null.`,
      },
      createdAt: {
        bsonType: "date",
        description: "Timestamp when the payment was created.",
      },
      updatedAt: {
        bsonType: "date",
        description: "Timestamp of the most recent update.",
      },
    },
  },
};

export const paymentIndexes: IndexDescription[] = [
  {
    key: { transactionId: 1 },
    name: "transactionId_1",
    unique: true,
  },
  {
    key: { appointmentId: 1 },
    name: "appointmentId_1",
  },
  {
    key: { patientId: 1, createdAt: -1 },
    name: "patientId_1_createdAt_-1",
  },
  {
    key: { status: 1, createdAt: -1 },
    name: "status_1_createdAt_-1",
  },
  {
    key: { gateway: 1, gatewayTransactionId: 1 },
    name: "gateway_1_gatewayTransactionId_1",
    partialFilterExpression: { gatewayTransactionId: { $type: "string" } },
  },
];
