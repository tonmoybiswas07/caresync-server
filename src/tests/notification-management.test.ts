import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { describe, it } from "node:test";
import express, { type Express } from "express";
import { ObjectId, type Db } from "mongodb";
import { createAuthenticate } from "../middleware/auth.js";
import { errorHandler } from "../middleware/error-handler.js";
import { notFoundHandler } from "../middleware/not-found-handler.js";
import {
  bookAppointment,
  cancelAppointment,
  updateAppointmentStatus,
} from "../modules/appointment/appointment.service.js";
import { createNotificationRouter } from "../modules/notification/notification.routes.js";
import { emitNotificationSafely } from "../modules/notification/notification.service.js";
import {
  handleSslCommerzFailureOrCancel,
  verifySslCommerzPayment,
} from "../modules/payment/payment.service.js";
import { issuePrescription } from "../modules/prescription/prescription.service.js";
import { submitReview } from "../modules/review/review.service.js";
import { signAccessToken } from "../security/jwt.js";
import {
  createFakeTransactionalClient,
  getCollectionDocs,
  type SeedDocument,
} from "./test-helpers.js";

const TEST_JWT_SECRET = randomBytes(32).toString("hex");
const FIXED_NOW = new Date("2027-02-10T10:00:00.000Z");

function tokenFor(user: SeedDocument): string {
  return signAccessToken(
    {
      userId: user._id.toHexString(),
      role: user.role as "admin" | "operator" | "patient",
    },
    { secret: TEST_JWT_SECRET, expiresInSeconds: 900 },
  );
}

function createFixture() {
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
  const doctorUser: SeedDocument = {
    _id: new ObjectId(),
    name: "Dr. Carol",
    email: "carol@example.com",
    passwordHash: "h3",
    role: "operator",
    status: "active",
    profileImage: null,
    createdAt: now,
    updatedAt: now,
  };
  const adminUser: SeedDocument = {
    _id: new ObjectId(),
    name: "Admin User",
    email: "admin@example.com",
    passwordHash: "h4",
    role: "admin",
    status: "active",
    profileImage: null,
    createdAt: now,
    updatedAt: now,
  };

  const doctorProfile: SeedDocument = {
    _id: new ObjectId(),
    userId: doctorUser._id,
    professionalTitle: "Cardiologist",
    specialization: "Cardiology",
    qualifications: ["MBBS"],
    experienceYears: 8,
    consultationFee: 1200,
    bio: "Specialist",
    languages: ["English"],
    clinicIds: [],
    licenseNumber: "LIC-1001",
    licenseDocuments: [],
    verificationStatus: "approved",
    averageRating: 0,
    totalReviews: 0,
    isAvailable: true,
    createdAt: now,
    updatedAt: now,
  };

  const slotDate = new Date("2027-02-15T00:00:00.000Z");
  const slot1: SeedDocument = {
    _id: new ObjectId(),
    doctorId: doctorProfile._id,
    clinicId: null,
    date: slotDate,
    startTime: "10:00",
    endTime: "10:30",
    consultationMode: "online",
    consultationFee: 1200,
    status: "available",
    createdAt: now,
    updatedAt: now,
  };

  const n1Id = new ObjectId();
  const n2Id = new ObjectId();
  const n3Id = new ObjectId();
  const otherNotifId = new ObjectId();

  const collections = new Map<string, SeedDocument[]>([
    ["users", [patient1, patient2, doctorUser, adminUser]],
    ["doctorProfiles", [doctorProfile]],
    ["slots", [slot1]],
    ["appointments", []],
    ["payments", []],
    ["prescriptions", []],
    ["reviews", []],
    [
      "notifications",
      [
        {
          _id: n1Id,
          recipientId: patient1._id,
          senderId: null,
          type: "appointment_booked",
          title: "Oldest",
          message: "Oldest notification",
          relatedId: null,
          relatedModel: null,
          isRead: false,
          readAt: null,
          actionUrl: "/appointments",
          createdAt: new Date("2027-02-01T10:00:00.000Z"),
        },
        {
          _id: n2Id,
          recipientId: patient1._id,
          senderId: null,
          type: "payment_success",
          title: "Middle",
          message: "Middle notification",
          relatedId: null,
          relatedModel: null,
          isRead: true,
          readAt: new Date("2027-02-02T12:00:00.000Z"),
          actionUrl: "/payments",
          createdAt: new Date("2027-02-02T10:00:00.000Z"),
        },
        {
          _id: n3Id,
          recipientId: patient1._id,
          senderId: null,
          type: "system",
          title: "Newest",
          message: "Newest notification",
          relatedId: null,
          relatedModel: null,
          isRead: false,
          readAt: null,
          actionUrl: "/dashboard",
          createdAt: new Date("2027-02-03T10:00:00.000Z"),
        },
        {
          _id: otherNotifId,
          recipientId: patient2._id,
          senderId: null,
          type: "system",
          title: "Bob Only",
          message: "Private to Bob",
          relatedId: null,
          relatedModel: null,
          isRead: false,
          readAt: null,
          actionUrl: "/notifications",
          createdAt: new Date("2027-02-04T10:00:00.000Z"),
        },
      ],
    ],
  ]);

  const { db, client } = createFakeTransactionalClient(collections);

  const app: Express = express();
  app.use(express.json());
  app.use(
    "/api/v1/notifications",
    createNotificationRouter({
      database: db,
      now: () => FIXED_NOW,
      authenticateMiddleware: createAuthenticate({
        database: db,
        jwtSecret: TEST_JWT_SECRET,
      }),
    }),
  );
  app.use(notFoundHandler);
  app.use(errorHandler);

  return {
    app,
    db,
    client,
    collections,
    users: { patient1, patient2, doctorUser, adminUser },
    doctorProfile,
    slot1,
    notifIds: { n1Id, n2Id, n3Id, otherNotifId },
  };
}

async function withServer(
  app: Express,
  run: (baseUrl: string) => Promise<void>,
): Promise<void> {
  const server: Server = await new Promise((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  try {
    const address = server.address() as AddressInfo;
    await run(`http://127.0.0.1:${address.port}`);
  } finally {
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  }
}

describe("Notification Management APIs", () => {
  it("requires authentication on notification endpoints", async () => {
    const { app, notifIds } = createFixture();
    await withServer(app, async (baseUrl) => {
      const res1 = await fetch(`${baseUrl}/api/v1/notifications/me`);
      assert.equal(res1.status, 401);
      const res2 = await fetch(`${baseUrl}/api/v1/notifications/unread-count`);
      assert.equal(res2.status, 401);
      const res3 = await fetch(
        `${baseUrl}/api/v1/notifications/${notifIds.n1Id.toHexString()}`,
      );
      assert.equal(res3.status, 401);
    });
  });

  it("lists own notifications paginated, sorted newest first, and filtered by isRead", async () => {
    const { app, users, notifIds } = createFixture();
    const token = tokenFor(users.patient1);

    await withServer(app, async (baseUrl) => {
      // Even if client passes another recipientId in query, only own notifications are returned.
      const res = await fetch(
        `${baseUrl}/api/v1/notifications/me?page=1&limit=2&recipientId=${users.patient2._id.toHexString()}`,
        { headers: { Authorization: `Bearer ${token}` } },
      );
      assert.equal(res.status, 200);
      const body = (await res.json()) as {
        success: boolean;
        data: {
          notifications: Array<{ id: string; title: string; recipientId: string }>;
        };
        meta: { page: number; limit: number; total: number; totalPages: number };
      };
      assert.equal(body.success, true);
      assert.equal(body.meta.total, 3);
      assert.equal(body.meta.totalPages, 2);
      assert.equal(body.meta.page, 1);
      assert.deepEqual(
        body.data.notifications.map((n) => n.id),
        [notifIds.n3Id.toHexString(), notifIds.n2Id.toHexString()],
      );
      assert.ok(
        body.data.notifications.every(
          (n) => n.recipientId === users.patient1._id.toHexString(),
        ),
      );

      const unreadRes = await fetch(
        `${baseUrl}/api/v1/notifications/me?isRead=false`,
        { headers: { Authorization: `Bearer ${token}` } },
      );
      assert.equal(unreadRes.status, 200);
      const unreadBody = (await unreadRes.json()) as {
        data: { notifications: Array<{ id: string; isRead: boolean }> };
      };
      assert.equal(unreadBody.data.notifications.length, 2);
      assert.ok(unreadBody.data.notifications.every((n) => n.isRead === false));
    });
  });

  it("returns unread count and supports mark read, mark unread, mark all read, and delete", async () => {
    const { app, users, notifIds } = createFixture();
    const token = tokenFor(users.patient1);

    await withServer(app, async (baseUrl) => {
      const count1 = await fetch(`${baseUrl}/api/v1/notifications/unread-count`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      assert.equal(count1.status, 200);
      assert.equal(
        ((await count1.json()) as { data: { unreadCount: number } }).data.unreadCount,
        2,
      );

      const readRes = await fetch(
        `${baseUrl}/api/v1/notifications/${notifIds.n1Id.toHexString()}/read`,
        { method: "PATCH", headers: { Authorization: `Bearer ${token}` } },
      );
      assert.equal(readRes.status, 200);
      const readBody = (await readRes.json()) as {
        data: { notification: { isRead: boolean; readAt: string | null } };
      };
      assert.equal(readBody.data.notification.isRead, true);
      assert.ok(readBody.data.notification.readAt);

      const unreadRes = await fetch(
        `${baseUrl}/api/v1/notifications/${notifIds.n1Id.toHexString()}/unread`,
        { method: "PATCH", headers: { Authorization: `Bearer ${token}` } },
      );
      assert.equal(unreadRes.status, 200);
      const unreadBody = (await unreadRes.json()) as {
        data: { notification: { isRead: boolean; readAt: string | null } };
      };
      assert.equal(unreadBody.data.notification.isRead, false);
      assert.equal(unreadBody.data.notification.readAt, null);

      const readAllRes = await fetch(`${baseUrl}/api/v1/notifications/read-all`, {
        method: "PATCH",
        headers: { Authorization: `Bearer ${token}` },
      });
      assert.equal(readAllRes.status, 200);
      assert.equal(
        ((await readAllRes.json()) as { data: { modifiedCount: number } }).data
          .modifiedCount,
        2,
      );

      const count2 = await fetch(`${baseUrl}/api/v1/notifications/unread-count`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      assert.equal(
        ((await count2.json()) as { data: { unreadCount: number } }).data.unreadCount,
        0,
      );

      const deleteRes = await fetch(
        `${baseUrl}/api/v1/notifications/${notifIds.n3Id.toHexString()}`,
        { method: "DELETE", headers: { Authorization: `Bearer ${token}` } },
      );
      assert.equal(deleteRes.status, 200);

      const afterDelete = await fetch(
        `${baseUrl}/api/v1/notifications/${notifIds.n3Id.toHexString()}`,
        { headers: { Authorization: `Bearer ${token}` } },
      );
      assert.equal(afterDelete.status, 404);
    });
  });

  it("enforces strict recipient ownership across GET, PATCH, and DELETE", async () => {
    const { app, users, notifIds } = createFixture();
    const aliceToken = tokenFor(users.patient1);
    const bobNotif = notifIds.otherNotifId.toHexString();

    await withServer(app, async (baseUrl) => {
      const getRes = await fetch(`${baseUrl}/api/v1/notifications/${bobNotif}`, {
        headers: { Authorization: `Bearer ${aliceToken}` },
      });
      assert.equal(getRes.status, 403);

      const readRes = await fetch(
        `${baseUrl}/api/v1/notifications/${bobNotif}/read`,
        { method: "PATCH", headers: { Authorization: `Bearer ${aliceToken}` } },
      );
      assert.equal(readRes.status, 403);

      const delRes = await fetch(`${baseUrl}/api/v1/notifications/${bobNotif}`, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${aliceToken}` },
      });
      assert.equal(delRes.status, 403);
    });
  });

  it("allows admin system notifications and blocks non-admins and unsafe content/URLs", async () => {
    const { app, users } = createFixture();
    const patientToken = tokenFor(users.patient1);
    const adminToken = tokenFor(users.adminUser);

    await withServer(app, async (baseUrl) => {
      const forbidden = await fetch(`${baseUrl}/api/v1/notifications/system`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${patientToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          recipientId: users.patient1._id.toHexString(),
          title: "Maintenance",
          message: "Scheduled downtime tonight.",
        }),
      });
      assert.equal(forbidden.status, 403);

      const unsafeUrl = await fetch(`${baseUrl}/api/v1/notifications/system`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${adminToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          recipientId: users.patient1._id.toHexString(),
          title: "Check this",
          message: "Click below",
          actionUrl: "https://evil.example.com/phish",
        }),
      });
      assert.equal(unsafeUrl.status, 400);

      const protocolRelative = await fetch(
        `${baseUrl}/api/v1/notifications/system`,
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${adminToken}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            recipientId: users.patient1._id.toHexString(),
            title: "Check this",
            message: "Click below",
            actionUrl: "//evil.example.com",
          }),
        },
      );
      assert.equal(protocolRelative.status, 400);

      const htmlInject = await fetch(`${baseUrl}/api/v1/notifications/system`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${adminToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          recipientId: users.patient1._id.toHexString(),
          title: "<script>alert(1)</script>",
          message: "Scheduled maintenance.",
        }),
      });
      assert.equal(htmlInject.status, 400);

      const valid = await fetch(`${baseUrl}/api/v1/notifications/system`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${adminToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          recipientId: users.patient1._id.toHexString(),
          title: "System Maintenance",
          message: "Platform maintenance starts at 02:00 UTC.",
          actionUrl: "/dashboard",
        }),
      });
      assert.equal(valid.status, 201);
      const created = (await valid.json()) as {
        data: {
          notification: {
            title: string;
            actionUrl: string | null;
            senderId: string | null;
          };
        };
      };
      assert.equal(created.data.notification.title, "System Maintenance");
      assert.equal(created.data.notification.actionUrl, "/dashboard");
      assert.equal(
        created.data.notification.senderId,
        users.adminUser._id.toHexString(),
      );
    });
  });

  it("emits deduplicated notifications across appointment, payment, prescription, and review flows", async () => {
    const { db, client, collections, users, doctorProfile, slot1 } =
      createFixture();
    // Clear pre-seeded notifications for clean event counting.
    collections.set("notifications", []);

    // 1. Book appointment -> patient & doctor receive appointment_booked
    const booked = await bookAppointment(
      users.patient1._id,
      {
        slotId: slot1._id,
        consultationMode: "online",
        reasonForVisit: "Chest pain checkup",
        symptoms: "chest tightness",
      },
      { database: db, client, now: () => FIXED_NOW },
    );

    let notifs = getCollectionDocs(collections, "notifications");
    assert.equal(
      notifs.filter((n) => n.type === "appointment_booked").length,
      2,
    );

    // 2. Confirm appointment -> patient receives appointment_confirmed
    await updateAppointmentStatus(
      new ObjectId(booked.id),
      { userId: users.doctorUser._id, role: "operator" },
      "confirmed",
      null,
      { database: db, client, now: () => FIXED_NOW },
    );
    notifs = getCollectionDocs(collections, "notifications");
    assert.equal(
      notifs.filter((n) => n.type === "appointment_confirmed").length,
      1,
    );

    // 3. Payment verified (and retried) -> only one payment_success notification
    const paymentId = new ObjectId();
    collections.get("payments")?.push({
      _id: paymentId,
      appointmentId: new ObjectId(booked.id),
      patientId: users.patient1._id,
      gateway: "sslcommerz",
      transactionId: "CS-TEST-12345",
      valId: null,
      amount: 1200,
      currency: "BDT",
      status: "pending",
      gatewayResponse: null,
      paidAt: null,
      failureReason: null,
      createdAt: FIXED_NOW,
      updatedAt: FIXED_NOW,
    });

    const mockGateway = {
      createSession: async () => {
        throw new Error("not used");
      },
      validateTransaction: async () => ({
        status: "VALID",
        tranId: "CS-TEST-12345",
        valId: "VAL-123",
        amount: 1200,
        currency: "BDT",
        storeId: "test_store",
        bankTranId: "BANK-123",
        cardType: "VISA",
        riskLevel: "0",
        riskTitle: "Safe",
      }),
    };

    const paymentDeps = {
      database: db,
      client,
      gatewayClient: mockGateway,
      sslcommerzConfig: {
        storeId: "test_store",
        storePassword: "test_password",
        baseUrl: "https://sandbox.sslcommerz.com",
        clientUrl: "http://localhost:3000",
        serverUrl: "http://localhost:5000",
      },
      now: () => FIXED_NOW,
    };

    await verifySslCommerzPayment(
      { tranId: "CS-TEST-12345", valId: "VAL-123" },
      paymentDeps,
    );
    // Retry / duplicate IPN callback
    await verifySslCommerzPayment(
      { tranId: "CS-TEST-12345", valId: "VAL-123" },
      paymentDeps,
    );

    notifs = getCollectionDocs(collections, "notifications");
    assert.equal(notifs.filter((n) => n.type === "payment_success").length, 1);

    // 4. Transition confirmed -> in_progress -> completed, issue prescription -> prescription_created, submit review -> review_received
    await updateAppointmentStatus(
      new ObjectId(booked.id),
      { userId: users.doctorUser._id, role: "operator" },
      "in_progress",
      null,
      { database: db, client, now: () => FIXED_NOW },
    );
    await updateAppointmentStatus(
      new ObjectId(booked.id),
      { userId: users.doctorUser._id, role: "operator" },
      "completed",
      null,
      { database: db, client, now: () => FIXED_NOW },
    );

    await issuePrescription(
      users.doctorUser._id,
      {
        appointmentId: new ObjectId(booked.id),
        diagnosis: "Mild gastritis",
        medicines: [
          {
            name: "Omeprazole",
            dosage: "20mg",
            frequency: "Once daily",
            duration: "14 days",
          },
        ],
        tests: [],
        advice: "Avoid spicy food",
        followUpDate: null,
        notes: null,
      },
      { database: db },
    );

    await submitReview(
      users.patient1._id,
      {
        appointmentId: new ObjectId(booked.id),
        rating: 5,
        comment: "Very attentive consultation.",
      },
      { database: db, client, now: () => FIXED_NOW },
    );

    notifs = getCollectionDocs(collections, "notifications");
    assert.equal(
      notifs.filter((n) => n.type === "prescription_created").length,
      1,
    );
    const reviewNotif = notifs.find((n) => n.type === "review_received");
    assert.ok(reviewNotif);
    assert.equal(
      (reviewNotif.recipientId as ObjectId).toHexString(),
      (doctorProfile.userId as ObjectId).toHexString(),
    );

    // 5. Payment failure callback emits payment_failed once
    const failedPaymentId = new ObjectId();
    collections.get("payments")?.push({
      _id: failedPaymentId,
      appointmentId: new ObjectId(booked.id),
      patientId: users.patient1._id,
      gateway: "sslcommerz",
      transactionId: "CS-TEST-FAIL-1",
      valId: null,
      amount: 1200,
      currency: "BDT",
      status: "pending",
      gatewayResponse: null,
      paidAt: null,
      failureReason: null,
      createdAt: FIXED_NOW,
      updatedAt: FIXED_NOW,
    });
    await handleSslCommerzFailureOrCancel(
      { tranId: "CS-TEST-FAIL-1", status: "FAILED" },
      "failed",
      paymentDeps,
    );
    notifs = getCollectionDocs(collections, "notifications");
    assert.equal(notifs.filter((n) => n.type === "payment_failed").length, 1);

    // 6. Cancellation notification on another appointment
    const slot2Id = new ObjectId();
    collections.get("slots")?.push({
      _id: slot2Id,
      doctorId: doctorProfile._id,
      clinicId: null,
      date: new Date("2027-02-16T00:00:00.000Z"),
      startTime: "11:00",
      endTime: "11:30",
      consultationMode: "online",
      consultationFee: 1200,
      status: "available",
      createdAt: FIXED_NOW,
      updatedAt: FIXED_NOW,
    });
    const booked2 = await bookAppointment(
      users.patient2._id,
      {
        slotId: slot2Id,
        consultationMode: "online",
        reasonForVisit: "Follow up",
        symptoms: null,
      },
      { database: db, client, now: () => FIXED_NOW },
    );
    await cancelAppointment(
      new ObjectId(booked2.id),
      { userId: users.patient2._id, role: "patient" },
      "Schedule conflict",
      { database: db, client, now: () => FIXED_NOW },
    );
    notifs = getCollectionDocs(collections, "notifications");
    assert.equal(
      notifs.filter((n) => n.type === "appointment_cancelled").length,
      1,
    );
  });

  it("swallows notification persistence failures in emitNotificationSafely", async () => {
    const brokenDb = {
      collection() {
        return {
          findOne: async () => {
            throw new Error("Simulated DB outage");
          },
          insertOne: async () => {
            throw new Error("Simulated DB outage");
          },
        };
      },
    } as unknown as Db;

    await assert.doesNotReject(
      emitNotificationSafely(
        {
          recipientId: new ObjectId(),
          type: "system",
          title: "Test",
          message: "Should not throw",
        },
        brokenDb,
      ),
    );
  });
});
