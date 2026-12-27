import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ObjectId } from "mongodb";
import { createNotification } from "../modules/notification/notification.model.js";
import {
  PAYMENT_FAILURE_REASON_MAX_LENGTH,
  PAYMENT_METHOD_MAX_LENGTH,
  createPayment,
} from "../modules/payment/payment.model.js";
import { containsSensitiveContent } from "../security/sensitive-content.js";
import {
  createTestFixture,
  expectCodedError,
  getCollectionDocs,
  type TestContext,
} from "./test-helpers.js";

function paymentInput(context: TestContext, overrides: Record<string, unknown> = {}) {
  return {
    appointmentId: context.ids.appointmentId,
    patientId: context.ids.patientId,
    transactionId: "TXN-SEC-1001",
    gateway: "sslcommerz" as const,
    amount: 500,
    currency: "BDT",
    ...overrides,
  };
}

function notificationInput(context: TestContext, overrides: Record<string, unknown> = {}) {
  return {
    recipientId: context.ids.patientId,
    type: "appointment_confirmed" as const,
    title: "Appointment confirmed",
    message: "Your appointment has been confirmed.",
    ...overrides,
  };
}

// Synthetic test card number (standard Visa test PAN passing Luhn check).
const TEST_LUHN_CARD = ["4111", "1111", "1111", "1111"].join(" ");
// Synthetic test Stripe-like secret shaped string constructed at runtime.
const TEST_STRIPE_SECRET = ["sk", "test", "ExampleOnly123456"].join("_");
const TEST_STRIPE_WEBHOOK = ["whsec", "ExampleOnly123456"].join("_");
const TEST_JWT = [
  "eyJhbGciOiJIUzI1NiJ9",
  "eyJzdWIiOiIxMjM0NTY3ODkwIn0",
  "c2lnbmF0dXJlMTIzNDU2",
].join(".");

describe("Sensitive content detector", () => {
  it("flags common credential assignments, keys, tokens, and Luhn-valid cards", () => {
    assert.equal(containsSensitiveContent("password=exampleValue"), true);
    assert.equal(containsSensitiveContent("store_passwd=exampleValue"), true);
    assert.equal(containsSensitiveContent("api_secret: exampleValue"), true);
    assert.equal(containsSensitiveContent("secret_key=exampleValue"), true);
    assert.equal(containsSensitiveContent("access_token=exampleValue"), true);
    assert.equal(containsSensitiveContent("refresh_token: exampleValue"), true);
    assert.equal(containsSensitiveContent("cvv: 999"), true);
    assert.equal(containsSensitiveContent("pin is 1234"), true);
    assert.equal(containsSensitiveContent("Bearer abcdefghijklmnopqrstuvwx"), true);
    assert.equal(containsSensitiveContent(TEST_JWT), true);
    assert.equal(containsSensitiveContent(TEST_STRIPE_SECRET), true);
    assert.equal(containsSensitiveContent(TEST_STRIPE_WEBHOOK), true);
    assert.equal(containsSensitiveContent("AKIAIOSFODNN7EXAMPLE"), true);
    assert.equal(containsSensitiveContent("-----BEGIN RSA PRIVATE KEY-----"), true);
    assert.equal(containsSensitiveContent(`number ${TEST_LUHN_CARD}`), true);
  });

  it("allows benign telehealth text and epoch timestamps", () => {
    assert.equal(
      containsSensitiveContent("Your appointment #123 is confirmed for 2027-01-15 at 09:00."),
      false,
    );
    assert.equal(
      containsSensitiveContent("Payment of BDT 500 succeeded. Receipt is ready."),
      false,
    );
    assert.equal(containsSensitiveContent("Timestamp 1735286400000"), false);
    assert.equal(containsSensitiveContent("Ref TXN-20261227-987654"), false);
  });
});

describe("Payment security hardening", () => {
  it("recursively strips sensitive and unsafe keys while preserving legitimate metadata", async () => {
    const context = createTestFixture();
    const rawDate = new Date("2027-01-15T10:00:00.000Z");
    const response: Record<string, unknown> = {
      tran_id: "TXN-SEC-1001",
      val_id: "VAL-12345",
      bank_tran_id: "BANK-99",
      status: "VALID",
      currency_type: "BDT",
      store_amount: 485.5,
      processedAt: rawDate,
      cardNumber: TEST_LUHN_CARD,
      cvv: "123",
      cvc: "456",
      store_passwd: "secret-pass",
      api_secret: "secret-api",
      secret_key: "secret-key",
      access_token: "tok-access",
      refresh_token: "tok-refresh",
      password: "pw",
      authorization: "Bearer xyz",
      routing_number: "123456789",
      iban: "GB82WEST12345698765432",
      nested: {
        payment_intent: "pi_1234567890",
        credentials: { user: "u", pass: "p" },
        privateKey: "pem",
        ok: true,
        ignored: undefined,
      },
      events: [
        { type: "authorized", apiKey: "k", amount: 500 },
        { type: "settled", auth_header: "Bearer abc", sessionCookie: "s=1" },
      ],
    };
    Object.defineProperty(response, "__proto__", {
      value: { polluted: true },
      enumerable: true,
    });
    Object.defineProperty(response, "constructor", {
      value: "bad",
      enumerable: true,
    });

    const payment = await createPayment(
      paymentInput(context, { gatewayResponse: response }),
      context.db,
    );

    // Date must be cloned so mutating the caller object does not alter stored data.
    rawDate.setUTCFullYear(2099);

    const saved = getCollectionDocs(context.collections, "payments")[0];
    assert.ok(saved);
    const sanitized = saved.gatewayResponse as Record<string, unknown>;
    assert.equal(sanitized.tran_id, "TXN-SEC-1001");
    assert.equal(sanitized.val_id, "VAL-12345");
    assert.equal(sanitized.bank_tran_id, "BANK-99");
    assert.equal(sanitized.status, "VALID");
    assert.equal(sanitized.currency_type, "BDT");
    assert.equal(sanitized.store_amount, 485.5);
    assert.equal((sanitized.processedAt as Date).toISOString(), "2027-01-15T10:00:00.000Z");

    for (const forbidden of [
      "cardNumber",
      "cvv",
      "cvc",
      "store_passwd",
      "api_secret",
      "secret_key",
      "access_token",
      "refresh_token",
      "password",
      "authorization",
      "routing_number",
      "iban",
      "constructor",
    ]) {
      assert.equal(Object.hasOwn(sanitized, forbidden), false, `Expected ${forbidden} to be stripped`);
    }
    assert.equal(({} as Record<string, unknown>).polluted, undefined);

    const nested = sanitized.nested as Record<string, unknown>;
    assert.deepEqual(nested, { payment_intent: "pi_1234567890", ok: true });
    assert.deepEqual(sanitized.events, [
      { type: "authorized", amount: 500 },
      { type: "settled" },
    ]);
    assert.ok(payment.gatewayResponse);
  });

  it("rejects sensitive string values placed under generic gatewayResponse keys", async () => {
    const context = createTestFixture();
    await expectCodedError(
      () =>
        createPayment(
          paymentInput(context, {
            gatewayResponse: { note: `Customer sent ${TEST_LUHN_CARD}` },
          }),
          context.db,
        ),
      "PaymentValidationError",
      "INVALID_GATEWAY_RESPONSE",
    );
    await expectCodedError(
      () =>
        createPayment(
          paymentInput(context, {
            gatewayResponse: { debug: TEST_STRIPE_SECRET },
          }),
          context.db,
        ),
      "PaymentValidationError",
      "INVALID_GATEWAY_RESPONSE",
    );
  });

  it("handles null, undefined, primitive, malformed, circular, deep, and oversized gatewayResponse", async () => {
    const context = createTestFixture();

    const pNull = await createPayment(
      paymentInput(context, { transactionId: "TXN-N1", gatewayResponse: null }),
      context.db,
    );
    assert.equal(pNull.gatewayResponse, null);

    const pUndef = await createPayment(
      paymentInput(context, { transactionId: "TXN-N2", gatewayResponse: undefined }),
      context.db,
    );
    assert.equal(pUndef.gatewayResponse, null);

    for (const malformed of ["text", 42, true, ["a"], new Date(), new (class Custom {})()]) {
      await expectCodedError(
        () => createPayment(paymentInput(context, { gatewayResponse: malformed }), context.db),
        "PaymentValidationError",
        "INVALID_GATEWAY_RESPONSE",
      );
    }

    const circular: Record<string, unknown> = { ok: true };
    circular.self = circular;
    await expectCodedError(
      () => createPayment(paymentInput(context, { gatewayResponse: circular }), context.db),
      "PaymentValidationError",
      "INVALID_GATEWAY_RESPONSE",
    );

    // Exceeds MAX_GATEWAY_RESPONSE_DEPTH (10).
    let deep: Record<string, unknown> = { leaf: "value" };
    for (let i = 0; i < 12; i += 1) {
      deep = { child: deep };
    }
    await expectCodedError(
      () => createPayment(paymentInput(context, { gatewayResponse: deep }), context.db),
      "PaymentValidationError",
      "INVALID_GATEWAY_RESPONSE",
    );

    // Exceeds MAX_GATEWAY_RESPONSE_NODES (1000).
    const oversized: Record<string, unknown> = {};
    for (let i = 0; i < 1001; i += 1) {
      oversized[`k${i}`] = i;
    }
    await expectCodedError(
      () => createPayment(paymentInput(context, { gatewayResponse: oversized }), context.db),
      "PaymentValidationError",
      "INVALID_GATEWAY_RESPONSE",
    );

    await expectCodedError(
      () =>
        createPayment(
          paymentInput(context, { gatewayResponse: { badDate: new Date("invalid") } }),
          context.db,
        ),
      "PaymentValidationError",
      "INVALID_GATEWAY_RESPONSE",
    );

    await expectCodedError(
      () =>
        createPayment(
          paymentInput(context, { gatewayResponse: { badNum: Number.POSITIVE_INFINITY } }),
          context.db,
        ),
      "PaymentValidationError",
      "INVALID_GATEWAY_RESPONSE",
    );
  });

  it("normalizes transactionId and gatewayTransactionId and rejects empty/whitespace values", async () => {
    const context = createTestFixture();

    const payment = await createPayment(
      paymentInput(context, {
        transactionId: "  TXN-TRIM-1  ",
        gatewayTransactionId: "  VAL-TRIM-1  ",
        gateway: "stripe",
        currency: " usd ",
      }),
      context.db,
    );
    assert.equal(payment.transactionId, "TXN-TRIM-1");
    assert.equal(payment.gatewayTransactionId, "VAL-TRIM-1");
    assert.equal(payment.gateway, "stripe");
    assert.equal(payment.currency, "USD");
    assert.equal(payment.status, "pending");

    const omittedGatewayTxn = await createPayment(
      paymentInput(context, { transactionId: "TXN-TRIM-2" }),
      context.db,
    );
    assert.equal(omittedGatewayTxn.gatewayTransactionId, null);

    for (const invalidGatewayTxn of ["", "   ", "x".repeat(129), 123]) {
      await expectCodedError(
        () =>
          createPayment(
            paymentInput(context, { gatewayTransactionId: invalidGatewayTxn }),
            context.db,
          ),
        "PaymentValidationError",
        "INVALID_GATEWAY_TRANSACTION_ID",
      );
    }

    for (const invalidTxn of ["", "   ", "x".repeat(129), null]) {
      await expectCodedError(
        () => createPayment(paymentInput(context, { transactionId: invalidTxn }), context.db),
        "PaymentValidationError",
        "INVALID_TRANSACTION_ID",
      );
    }
  });

  it("validates paymentMethod and failureReason length and rejects sensitive content", async () => {
    const context = createTestFixture();

    await expectCodedError(
      () =>
        createPayment(
          paymentInput(context, {
            paymentMethod: "m".repeat(PAYMENT_METHOD_MAX_LENGTH + 1),
          }),
          context.db,
        ),
      "PaymentValidationError",
      "INVALID_TEXT",
    );
    await expectCodedError(
      () =>
        createPayment(
          paymentInput(context, {
            failureReason: "f".repeat(PAYMENT_FAILURE_REASON_MAX_LENGTH + 1),
          }),
          context.db,
        ),
      "PaymentValidationError",
      "INVALID_TEXT",
    );
    await expectCodedError(
      () =>
        createPayment(
          paymentInput(context, {
            failureReason: `Gateway rejected key ${TEST_STRIPE_SECRET}`,
          }),
          context.db,
        ),
      "PaymentValidationError",
      "SENSITIVE_CONTENT",
    );
  });
});

describe("Notification security hardening", () => {
  it("allows safe internal relative actionUrl routes", async () => {
    const context = createTestFixture();
    const safeRoutes = [
      "/dashboard",
      "/appointments",
      "/appointments/123",
      "/notifications",
      "/appointments?status=confirmed",
      "/appointments/123#summary",
      null,
      undefined,
    ];

    for (const route of safeRoutes) {
      const notification = await createNotification(
        notificationInput(context, { actionUrl: route }),
        context.db,
      );
      assert.equal(notification.actionUrl, route ?? null);
    }
  });

  it("rejects external, protocol-relative, script, traversal, and encoded unsafe actionUrls", async () => {
    const context = createTestFixture();
    const unsafeRoutes = [
      "https://external-domain.com",
      "http://external-domain.com",
      "//external-domain.com",
      "///external-domain.com",
      "javascript:alert(1)",
      "JAVASCRIPT:alert(1)",
      "data:text/html,<script>alert(1)</script>",
      "vbscript:msgbox(1)",
      "/\\external-domain.com",
      "/appointments//123",
      "/appointments/../admin",
      "/appointments/./123",
      "/%2fexternal-domain.com",
      "/%252fexternal-domain.com",
      "/%5cexternal-domain.com",
      "/appointments/%2e%2e/admin",
      "/appointments/123%00",
      "/appointments/123%20extra",
      "/appointments/123%",
      `/appointments/${"a".repeat(2050)}`,
      123,
    ];

    for (const route of unsafeRoutes) {
      await expectCodedError(
        () => createNotification(notificationInput(context, { actionUrl: route }), context.db),
        "NotificationValidationError",
        "INVALID_ACTION_URL",
      );
    }
  });

  it("rejects sensitive credentials, keys, and card numbers in title and message", async () => {
    const context = createTestFixture();

    await expectCodedError(
      () =>
        createNotification(
          notificationInput(context, { message: `Card charged: ${TEST_LUHN_CARD}` }),
          context.db,
        ),
      "NotificationValidationError",
      "SENSITIVE_CONTENT",
    );
    await expectCodedError(
      () =>
        createNotification(
          notificationInput(context, { title: "Alert password=secret" }),
          context.db,
        ),
      "NotificationValidationError",
      "SENSITIVE_CONTENT",
    );
    await expectCodedError(
      () =>
        createNotification(
          notificationInput(context, { message: `Token leaked: ${TEST_STRIPE_SECRET}` }),
          context.db,
        ),
      "NotificationValidationError",
      "SENSITIVE_CONTENT",
    );
  });

  it("validates recipientId, senderId, relatedId, relatedModel, and read state", async () => {
    const context = createTestFixture();

    await expectCodedError(
      () =>
        createNotification(
          notificationInput(context, { recipientId: "not-an-object-id" }),
          context.db,
        ),
      "NotificationValidationError",
      "INVALID_RECIPIENT_ID",
    );
    await expectCodedError(
      () =>
        createNotification(
          notificationInput(context, { senderId: "not-an-object-id" }),
          context.db,
        ),
      "NotificationValidationError",
      "INVALID_SENDER_ID",
    );
    await expectCodedError(
      () =>
        createNotification(
          notificationInput(context, { relatedId: "not-an-object-id" }),
          context.db,
        ),
      "NotificationValidationError",
      "INVALID_RELATED_ID",
    );
    await expectCodedError(
      () =>
        createNotification(
          notificationInput(context, { relatedModel: "UnknownModel" }),
          context.db,
        ),
      "NotificationValidationError",
      "INVALID_RELATED_MODEL",
    );
    await expectCodedError(
      () =>
        createNotification(
          notificationInput(context, { isRead: true, readAt: null }),
          context.db,
        ),
      "NotificationValidationError",
      "INVALID_READ_AT",
    );
    await expectCodedError(
      () =>
        createNotification(
          notificationInput(context, { isRead: false, readAt: new Date() }),
          context.db,
        ),
      "NotificationValidationError",
      "INVALID_READ_AT",
    );

    const readNotification = await createNotification(
      notificationInput(context, {
        senderId: context.ids.doctorUserId,
        relatedId: context.ids.appointmentId,
        relatedModel: "Appointment",
        isRead: true,
        readAt: new Date("2027-01-15T12:00:00.000Z"),
      }),
      context.db,
    );
    assert.equal(readNotification.isRead, true);
    assert.ok(readNotification.relatedId instanceof ObjectId);
  });
});
