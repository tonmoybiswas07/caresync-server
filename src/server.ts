import type { Server } from "node:http";
import { createApp } from "./app.js";
import { closeDatabase, connectToDatabase } from "./config/database.js";
import { env } from "./config/env.js";
import { initializeAppointmentModel } from "./modules/appointment/appointment.model.js";
import { initializeClinicModel } from "./modules/clinic/clinic.model.js";
import { initializeDepartmentModel } from "./modules/department/department.model.js";
import { initializeDoctorProfileModel } from "./modules/doctor-profile/doctor-profile.model.js";
import { initializeNotificationModel } from "./modules/notification/notification.model.js";
import { initializePaymentModel } from "./modules/payment/payment.model.js";
import { initializePrescriptionModel } from "./modules/prescription/prescription.model.js";
import { initializeReviewModel } from "./modules/review/review.model.js";
import { initializeSlotModel } from "./modules/slot/slot.model.js";
import { initializeUserModel } from "./modules/user/user.model.js";

const SHUTDOWN_TIMEOUT_MS = 10_000;

function registerShutdownHandlers(server: Server): void {
  let isShuttingDown = false;

  const shutdown = (signal: NodeJS.Signals): void => {
    if (isShuttingDown) {
      return;
    }
    isShuttingDown = true;
    console.log(`[server] ${signal} received, shutting down`);

    const forceExitTimer = setTimeout(() => {
      console.error("[server] Forced shutdown after timeout");
      process.exit(1);
    }, SHUTDOWN_TIMEOUT_MS);
    forceExitTimer.unref();

    server.close((closeError) => {
      clearTimeout(forceExitTimer);

      void closeDatabase()
        .then(() => {
          if (closeError) {
            console.error("[server] Failed to close HTTP server", closeError);
            process.exit(1);
          }

          console.log("[server] Shutdown complete");
          process.exit(0);
        })
        .catch((databaseError: unknown) => {
          console.error("[server] Failed to close database connection", databaseError);
          process.exit(1);
        });
    });
    server.closeIdleConnections();
  };

  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

async function bootstrap(): Promise<void> {
  await connectToDatabase();
  await initializeUserModel();
  await initializeDoctorProfileModel();
  await initializeDepartmentModel();
  await initializeClinicModel();
  await initializeSlotModel();
  await initializeAppointmentModel();
  await initializePaymentModel();
  await initializePrescriptionModel();
  await initializeReviewModel();
  await initializeNotificationModel();
  console.log(`[database] Connected to MongoDB database "${env.mongoDbName}"`);

  const app = createApp();
  const server = app.listen(env.port);

  server.once("listening", () => {
    console.log(`[server] CareSync API listening on http://localhost:${env.port} (${env.nodeEnv})`);
  });

  server.once("error", (error: Error) => {
    console.error("[server] Failed to start HTTP server", error);
    void closeDatabase().finally(() => process.exit(1));
  });

  registerShutdownHandlers(server);
}

bootstrap().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  console.error(`[server] Failed to start: ${message}`);
  void closeDatabase().finally(() => process.exit(1));
});
