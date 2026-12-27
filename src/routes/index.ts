import { Router } from "express";
import { adminRouter } from "../modules/admin/admin.routes.js";
import { appointmentRouter } from "../modules/appointment/appointment.routes.js";
import { authRouter } from "../modules/auth/auth.routes.js";
import { clinicRouter } from "../modules/clinic/clinic.routes.js";
import { departmentRouter } from "../modules/department/department.routes.js";
import { doctorProfileRouter } from "../modules/doctor-profile/doctor-profile.routes.js";
import { doctorRouter } from "../modules/doctor/doctor.routes.js";
import { healthRouter, healthV1Router } from "../modules/health/health.routes.js";
import { notificationRouter } from "../modules/notification/notification.routes.js";
import { paymentRouter } from "../modules/payment/payment.routes.js";
import { prescriptionRouter } from "../modules/prescription/prescription.routes.js";
import { reviewRouter } from "../modules/review/review.routes.js";
import { slotRouter } from "../modules/slot/slot.routes.js";
import { userRouter } from "../modules/user/user.routes.js";

/** Primary versioned API router mounted at /api/v1. */
export const apiV1Router: Router = Router();
apiV1Router.use("/health", healthV1Router);
apiV1Router.use("/auth", authRouter);
apiV1Router.use("/users", userRouter);
apiV1Router.use("/doctor-profiles", doctorProfileRouter);
apiV1Router.use("/doctors", doctorRouter);
apiV1Router.use("/slots", slotRouter);
apiV1Router.use("/appointments", appointmentRouter);
apiV1Router.use("/payments", paymentRouter);
apiV1Router.use("/prescriptions", prescriptionRouter);
apiV1Router.use("/reviews", reviewRouter);
apiV1Router.use("/departments", departmentRouter);
apiV1Router.use("/clinics", clinicRouter);
apiV1Router.use("/notifications", notificationRouter);
apiV1Router.use("/admin", adminRouter);

/** Legacy router mounted at /api to preserve existing GET /api/health consumers. */
export const apiRouter: Router = Router();
apiRouter.use("/health", healthRouter);
