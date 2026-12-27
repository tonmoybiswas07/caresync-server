import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { describe, it } from "node:test";
import express, { type Express } from "express";
import { ObjectId } from "mongodb";
import { createAuthenticate } from "../middleware/auth.js";
import { errorHandler } from "../middleware/error-handler.js";
import { notFoundHandler } from "../middleware/not-found-handler.js";
import { createSslCommerzGatewayClient } from "../modules/payment/payment.gateway.js";
import { createPaymentRouter } from "../modules/payment/payment.routes.js";
import { signAccessToken } from "../security/jwt.js";
import {
  createFakeTransactionalClient,
  getCollectionDocs,
  type SeedDocument,
} from "./test-helpers.js";

const TEST_JWT_SECRET = randomBytes(32).toString("hex");
const TEST_STORE_ID = "caresync_sandbox_test";
const TEST_STORE_PASSWORD = "sandbox_only_password";
const FIXED_NOW = new Date("2027-01-10T10:00:00.000Z");

function tokenFor(user: SeedDocument): string {
  return signAccessToken(
    {
      userId: user._id.toHexString(),
      role: user.role as "admin" | "operator" | "patient",
    },
    { secret: TEST_JWT_SECRET, expiresInSeconds: 900 },
  );
}

function createPaymentTestApp(
  mockFetch: typeof fetch,
  overrides: {
    appointmentStatus?: string;
    appointmentPaymentStatus?: string;
  } = {},
) {
  const now = FIXED_NOW;
  const patient1: SeedDocument = {
    _id: new ObjectId(),
    name: "Alice Patient",
    email: "alice@example.com",
    passwordHash: "h1",
    role: "patient",
    status: "active",
    profileImage: null,
    createdAt: now,
    updatedAt: now,
  };
  const patient2: SeedDocument = {
    _id: new ObjectId(),
    name: "Bob Patient",
    email: "bob@example.com",
    passwordHash: "h2",
    role: "patient",
    status: "active",
    profileImage: null,
    createdAt: now,
    updatedAt: now,
  };
  const operatorUser: SeedDocument = {
    _id: new ObjectId(),
    name: "Dr. One",
    email: "op@example.com",
    passwordHash: "h3",
    role: "operator",
    status: "active",
    profileImage: null,
    createdAt: now,
    updatedAt: now,
  };
  const adminUser: SeedDocument = {
    _id: new ObjectId(),
    name: "Admin",
    email: "admin@example.com",
    passwordHash: "h4",
    role: "admin",
    status: "active",
    profileImage: null,
    createdAt: now,
    updatedAt: now,
  };

  const appointmentId = new ObjectId();
  const appointment: SeedDocument = {
    _id: appointmentId,
    patientId: patient1._id,
    doctorId: new ObjectId(),
    clinicId: null,
    slotId: new ObjectId(),
    appointmentDate: new Date("2027-01-20T00:00:00.000Z"),
    startTime: "09:00",
    endTime: "09:30",
    consultationMode: "online",
    consultationFee: 1200,
    status: overrides.appointmentStatus ?? "pending",
    paymentStatus: overrides.appointmentPaymentStatus ?? "unpaid",
    createdAt: now,
    updatedAt: now,
  };

  const collections = new Map<string, SeedDocument[]>([
    ["users", [patient1, patient2, operatorUser, adminUser]],
    ["appointments", [appointment]],
    ["payments", []],
  ]);

  const { db, client } = createFakeTransactionalClient(collections, [
    { collection: "payments", fields: ["transactionId"] },
  ]);
  const authenticate = createAuthenticate({ database: db, jwtSecret: TEST_JWT_SECRET });

  const sslcommerzConfig = {
    storeId: TEST_STORE_ID,
    storePassword: TEST_STORE_PASSWORD,
    baseUrl: "https://sandbox.sslcommerz.com",
    clientUrl: "http://localhost:3000",
    serverUrl: "http://localhost:5001",
  };
  const gatewayClient = createSslCommerzGatewayClient(sslcommerzConfig, mockFetch);

  const app = express();
  app.use(express.json());
  app.use(express.urlencoded({ extended: true }));
  app.use(
    "/api/v1/payments",
    createPaymentRouter({
      database: db,
      client,
      gatewayClient,
      sslcommerzConfig,
      now: () => FIXED_NOW,
      authenticateMiddleware: authenticate,
    }),
  );
  app.use(notFoundHandler);
  app.use(errorHandler);

  return {
    app,
    collections,
    users: { patient1, patient2, operatorUser, adminUser },
    appointmentId,
  };
}

async function withServer(
  app: Express,
  run: (baseUrl: string) => Promise<void>,
): Promise<void> {
  const server: Server = await new Promise((resolve) => {
    const instance = app.listen(0, "127.0.0.1", () => resolve(instance));
  });
  try {
    const address = server.address() as AddressInfo;
    await run(`http://127.0.0.1:${address.port}`);
  } finally {
    await new Promise<void>((resolve, reject) => {
      server.closeIdleConnections();
      server.close((error) => (error ? reject(error) : resolve()));
    });
  }
}

describe("SSLCommerz payment initiation", () => {
  it("initiates sandbox session for own eligible appointment and blocks unauthorized/invalid requests", async () => {
    let lastSessionBody = "";
    const mockFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      if (url.includes("/gwprocess/v4/api.php")) {
        lastSessionBody = String(init?.body ?? "");
        return new Response(
          JSON.stringify({
            status: "SUCCESS",
            sessionkey: "SESS_12345",
            GatewayPageURL: "https://sandbox.sslcommerz.com/EasyCheckOut/test123",
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      throw new Error(`Unexpected fetch URL: ${url}`);
    };

    const { app, collections, users, appointmentId } = createPaymentTestApp(mockFetch);
    const p1Token = tokenFor(users.patient1);
    const p2Token = tokenFor(users.patient2);
    const opToken = tokenFor(users.operatorUser);

    await withServer(app, async (baseUrl) => {
      // Unauthenticated -> 401
      assert.equal(
        (
          await fetch(`${baseUrl}/api/v1/payments/initiate`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ appointmentId: appointmentId.toHexString() }),
          })
        ).status,
        401,
      );

      // Operator cannot initiate -> 403
      assert.equal(
        (
          await fetch(`${baseUrl}/api/v1/payments/initiate`, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${opToken}`,
            },
            body: JSON.stringify({ appointmentId: appointmentId.toHexString() }),
          })
        ).status,
        403,
      );

      // Other patient cannot pay -> 403
      assert.equal(
        (
          await fetch(`${baseUrl}/api/v1/payments/initiate`, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${p2Token}`,
            },
            body: JSON.stringify({ appointmentId: appointmentId.toHexString() }),
          })
        ).status,
        403,
      );

      // Invalid appointmentId and disallowed fields (amount, currency) -> 400
      for (const badBody of [
        { appointmentId: "invalid-id" },
        { appointmentId: appointmentId.toHexString(), amount: 1 },
        { appointmentId: appointmentId.toHexString(), currency: "USD" },
      ]) {
        assert.equal(
          (
            await fetch(`${baseUrl}/api/v1/payments/initiate`, {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                Authorization: `Bearer ${p1Token}`,
              },
              body: JSON.stringify(badBody),
            })
          ).status,
          400,
        );
      }

      // Valid initiation -> 201
      const okRes = await fetch(`${baseUrl}/api/v1/payments/initiate`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${p1Token}`,
        },
        body: JSON.stringify({ appointmentId: appointmentId.toHexString() }),
      });
      assert.equal(okRes.status, 201);
      const okBody = (await okRes.json()) as {
        data: { paymentId: string; transactionId: string; gatewayPageUrl: string };
      };
      assert.ok(okBody.data.paymentId);
      assert.ok(okBody.data.transactionId.startsWith("CS_"));
      assert.equal(
        okBody.data.gatewayPageUrl,
        "https://sandbox.sslcommerz.com/EasyCheckOut/test123",
      );
      assert.equal(JSON.stringify(okBody).includes(TEST_STORE_PASSWORD), false);
      assert.ok(lastSessionBody.includes("product_profile=non-physical-goods"));
      assert.ok(lastSessionBody.includes("total_amount=1200.00"));

      const stored = getCollectionDocs(collections, "payments")[0];
      assert.equal(stored?.status, "pending");
      assert.equal(stored?.amount, 1200);
      assert.equal(stored?.currency, "BDT");
    });
  });

  it("rejects already-paid/cancelled appointments, untrusted GatewayPageURL, and marks failed gateway init", async () => {
    const paidSetup = createPaymentTestApp(fetch, { appointmentPaymentStatus: "paid" });
    await withServer(paidSetup.app, async (baseUrl) => {
      const res = await fetch(`${baseUrl}/api/v1/payments/initiate`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${tokenFor(paidSetup.users.patient1)}`,
        },
        body: JSON.stringify({ appointmentId: paidSetup.appointmentId.toHexString() }),
      });
      assert.equal(res.status, 409);
    });

    const cancelledSetup = createPaymentTestApp(fetch, { appointmentStatus: "cancelled" });
    await withServer(cancelledSetup.app, async (baseUrl) => {
      const res = await fetch(`${baseUrl}/api/v1/payments/initiate`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${tokenFor(cancelledSetup.users.patient1)}`,
        },
        body: JSON.stringify({ appointmentId: cancelledSetup.appointmentId.toHexString() }),
      });
      assert.equal(res.status, 409);
    });

    // Untrusted GatewayPageURL host rejected -> 502 and payment marked failed
    const evilUrlSetup = createPaymentTestApp(async () => {
      return new Response(
        JSON.stringify({
          status: "SUCCESS",
          GatewayPageURL: "https://evil.example.com/phish",
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    });
    await withServer(evilUrlSetup.app, async (baseUrl) => {
      const res = await fetch(`${baseUrl}/api/v1/payments/initiate`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${tokenFor(evilUrlSetup.users.patient1)}`,
        },
        body: JSON.stringify({ appointmentId: evilUrlSetup.appointmentId.toHexString() }),
      });
      assert.equal(res.status, 502);
      assert.equal(getCollectionDocs(evilUrlSetup.collections, "payments")[0]?.status, "failed");
      assert.equal(
        getCollectionDocs(evilUrlSetup.collections, "appointments")[0]?.paymentStatus,
        "unpaid",
      );
    });
  });
});

describe("SSLCommerz success, validation, risk, idempotency, fail/cancel & IPN", () => {
  it("validates via Order Validation API, synchronizes Appointment, and handles idempotency & mismatches", async () => {
    let validationPayload: Record<string, unknown> = {};
    const mockFetch: typeof fetch = async (input) => {
      const url = String(input);
      if (url.includes("/gwprocess/v4/api.php")) {
        return new Response(
          JSON.stringify({
            status: "SUCCESS",
            sessionkey: "SESS_OK",
            GatewayPageURL: "https://sandbox.sslcommerz.com/EasyCheckOut/ok",
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.includes("/validator/api/validationserverAPI.php")) {
        return new Response(JSON.stringify(validationPayload), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      throw new Error(`Unexpected URL: ${url}`);
    };

    const { app, collections, users, appointmentId } = createPaymentTestApp(mockFetch);
    const p1Token = tokenFor(users.patient1);

    await withServer(app, async (baseUrl) => {
      const initRes = await fetch(`${baseUrl}/api/v1/payments/initiate`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${p1Token}`,
        },
        body: JSON.stringify({ appointmentId: appointmentId.toHexString() }),
      });
      const { transactionId, paymentId } = (
        (await initRes.json()) as { data: { transactionId: string; paymentId: string } }
      ).data;

      // Wrong amount rejected -> 400, remains pending/unpaid
      validationPayload = {
        status: "VALID",
        tran_id: transactionId,
        val_id: "VAL_BAD_AMT",
        amount: "100.00",
        currency: "BDT",
        store_id: TEST_STORE_ID,
      };
      assert.equal(
        (
          await fetch(`${baseUrl}/api/v1/payments/success`, {
            method: "POST",
            headers: { "Content-Type": "application/x-www-form-urlencoded" },
            body: new URLSearchParams({ tran_id: transactionId, val_id: "VAL_BAD_AMT" }).toString(),
          })
        ).status,
        400,
      );

      // Wrong currency & wrong tran_id rejected -> 400
      validationPayload = {
        status: "VALID",
        tran_id: transactionId,
        val_id: "VAL_BAD_CUR",
        amount: "1200.00",
        currency: "USD",
        store_id: TEST_STORE_ID,
      };
      assert.equal(
        (
          await fetch(`${baseUrl}/api/v1/payments/success`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ tran_id: transactionId, val_id: "VAL_BAD_CUR" }),
          })
        ).status,
        400,
      );

      validationPayload = {
        status: "VALID",
        tran_id: "CS_OTHER_TRAN",
        val_id: "VAL_BAD_TRAN",
        amount: "1200.00",
        currency: "BDT",
        store_id: TEST_STORE_ID,
      };
      assert.equal(
        (
          await fetch(`${baseUrl}/api/v1/payments/success`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ tran_id: transactionId, val_id: "VAL_BAD_TRAN" }),
          })
        ).status,
        400,
      );

      // Risky transaction (risk_level: "1") is held in pending state without marking paid
      validationPayload = {
        status: "VALID",
        tran_id: transactionId,
        val_id: "VAL_RISK",
        amount: "1200.00",
        currency: "BDT",
        store_id: TEST_STORE_ID,
        risk_level: "1",
        risk_title: "High Risk",
      };
      const riskRes = await fetch(`${baseUrl}/api/v1/payments/success`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tran_id: transactionId, val_id: "VAL_RISK" }),
      });
      assert.equal(riskRes.status, 200);
      const riskBody = (await riskRes.json()) as { data: { heldForReview: boolean } };
      assert.equal(riskBody.data.heldForReview, true);
      assert.equal(getCollectionDocs(collections, "appointments")[0]?.paymentStatus, "unpaid");

      // Valid non-risky callback + concurrent IPN: idempotent, updates Payment & Appointment
      validationPayload = {
        status: "VALID",
        tran_id: transactionId,
        val_id: "VAL_OK_999",
        amount: "1200.00",
        currency: "BDT",
        store_id: TEST_STORE_ID,
        card_type: "VISA-Dutch Bangla",
        risk_level: "0",
      };
      const [cbRes, ipnRes] = await Promise.all([
        fetch(`${baseUrl}/api/v1/payments/success`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ tran_id: transactionId, val_id: "VAL_OK_999" }),
        }),
        fetch(`${baseUrl}/api/v1/payments/ipn`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ tran_id: transactionId, val_id: "VAL_OK_999", status: "VALID" }),
        }),
      ]);
      assert.equal(cbRes.status, 200);
      assert.equal(ipnRes.status, 200);
      assert.equal(getCollectionDocs(collections, "payments").length, 1);
      assert.equal(getCollectionDocs(collections, "payments")[0]?.status, "paid");
      assert.equal(getCollectionDocs(collections, "appointments")[0]?.paymentStatus, "paid");
      assert.equal(getCollectionDocs(collections, "appointments")[0]?.status, "confirmed");

      // Fail callback cannot overwrite verified paid payment -> 409
      assert.equal(
        (
          await fetch(`${baseUrl}/api/v1/payments/fail`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ tran_id: transactionId, error: "Late fail" }),
          })
        ).status,
        409,
      );

      // Payment history & detail access control (never exposes gatewayResponse)
      const myList = await fetch(`${baseUrl}/api/v1/payments/me`, {
        headers: { Authorization: `Bearer ${p1Token}` },
      });
      assert.equal(myList.status, 200);
      const myListBody = (await myList.json()) as {
        data: { payments: Array<Record<string, unknown>> };
      };
      assert.equal(myListBody.data.payments.length, 1);
      assert.equal("gatewayResponse" in myListBody.data.payments[0]!, false);

      // Other patient cannot view payment -> 403, admin can -> 200
      assert.equal(
        (
          await fetch(`${baseUrl}/api/v1/payments/${paymentId}`, {
            headers: { Authorization: `Bearer ${tokenFor(users.patient2)}` },
          })
        ).status,
        403,
      );
      assert.equal(
        (
          await fetch(`${baseUrl}/api/v1/payments/${paymentId}`, {
            headers: { Authorization: `Bearer ${tokenFor(users.adminUser)}` },
          })
        ).status,
        200,
      );
    });
  });

  it("handles fail, cancel, and IPN network errors without marking appointments paid", async () => {
    let failValidation = false;
    const mockFetch: typeof fetch = async (input) => {
      const url = String(input);
      if (url.includes("/gwprocess/v4/api.php")) {
        return new Response(
          JSON.stringify({
            status: "SUCCESS",
            GatewayPageURL: "https://sandbox.sslcommerz.com/EasyCheckOut/failtest",
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (failValidation) {
        throw new Error("Network timeout");
      }
      return new Response(JSON.stringify({ status: "INVALID_TRANSACTION" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    };

    const { app, collections, users, appointmentId } = createPaymentTestApp(mockFetch);
    const p1Token = tokenFor(users.patient1);

    await withServer(app, async (baseUrl) => {
      const init1 = await fetch(`${baseUrl}/api/v1/payments/initiate`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${p1Token}`,
        },
        body: JSON.stringify({ appointmentId: appointmentId.toHexString() }),
      });
      const tran1 = ((await init1.json()) as { data: { transactionId: string } }).data
        .transactionId;

      // Network failure during IPN leaves payment pending and returns 502
      failValidation = true;
      assert.equal(
        (
          await fetch(`${baseUrl}/api/v1/payments/ipn`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ tran_id: tran1, val_id: "VAL_NET_ERR", status: "VALID" }),
          })
        ).status,
        502,
      );
      assert.equal(getCollectionDocs(collections, "payments")[0]?.status, "pending");
      assert.equal(getCollectionDocs(collections, "appointments")[0]?.paymentStatus, "unpaid");

      // Cancel callback marks attempt failed idempotently, never marks appointment paid
      const cancelRes = await fetch(`${baseUrl}/api/v1/payments/cancel`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tran_id: tran1 }),
      });
      assert.equal(cancelRes.status, 200);
      assert.equal(getCollectionDocs(collections, "payments")[0]?.status, "failed");
      assert.equal(getCollectionDocs(collections, "appointments")[0]?.paymentStatus, "unpaid");

      // Duplicate cancel is idempotent
      const dupCancel = await fetch(`${baseUrl}/api/v1/payments/cancel`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tran_id: tran1 }),
      });
      assert.equal(dupCancel.status, 200);
      assert.equal(
        ((await dupCancel.json()) as { data: { alreadyProcessed: boolean } }).data.alreadyProcessed,
        true,
      );

      // Unknown transaction ID in IPN -> 404
      assert.equal(
        (
          await fetch(`${baseUrl}/api/v1/payments/ipn`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ tran_id: "CS_UNKNOWN", val_id: "VAL_X" }),
          })
        ).status,
        404,
      );
    });
  });
});
