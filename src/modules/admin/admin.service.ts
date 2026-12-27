import type { Db, Document, Filter, ObjectId } from "mongodb";
import { getDatabase } from "../../config/database.js";
import { ApiError } from "../../utils/api-error.js";
import { getAppointmentCollection } from "../appointment/appointment.model.js";
import { getDoctorProfileCollection } from "../doctor-profile/doctor-profile.model.js";
import {
  listDoctorProfiles,
  toSafeDoctorProfile,
  type SafeDoctorProfile,
} from "../doctor-profile/doctor-profile.service.js";
import { getPaymentCollection } from "../payment/payment.model.js";
import { getUserCollection, type UserDocument } from "../user/user.model.js";
import { updateUserStatus } from "../user/user.service.js";
import { toSafeUser, type SafeUser } from "../auth/auth.service.js";
import type {
  ListOperatorsQuery,
  ListPendingVerificationsQuery,
} from "./admin.validation.js";

export interface AdminServiceDependencies {
  database?: Db;
}

export interface AdminDashboardSummary {
  users: {
    total: number;
    patients: number;
    operators: number;
    admins: number;
  };
  doctors: {
    approved: number;
    pendingVerification: number;
    rejected: number;
  };
  appointments: {
    total: number;
    pending: number;
    confirmed: number;
    inProgress: number;
    completed: number;
    cancelled: number;
  };
  payments: {
    successfulCount: number;
    successfulAmount: number;
  };
  recentUsers: Array<{
    id: string;
    name: string;
    email: string;
    role: string;
    status: string;
    createdAt: Date;
  }>;
  recentAppointments: Array<{
    id: string;
    patientId: string;
    doctorId: string;
    appointmentDate: Date;
    startTime: string;
    endTime: string;
    status: string;
    paymentStatus: string;
    consultationFee: number;
    createdAt: Date;
  }>;
}

export interface OperatorSummary {
  user: SafeUser;
  doctorProfile: SafeDoctorProfile | null;
}

export interface PaginatedOperatorsResult {
  operators: OperatorSummary[];
  meta: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
}

const RECENT_ITEMS_LIMIT = 5;

function resolveDb(database?: Db): Db {
  const db = database ?? getDatabase();
  if (!db) {
    throw new Error(
      "Database is not connected. Call connectToDatabase() before using the Admin service.",
    );
  }
  return db;
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function toCountMap(rows: Document[]): Map<string, number> {
  const map = new Map<string, number>();
  for (const row of rows) {
    const key = typeof row._id === "string" ? row._id : "";
    const count = typeof row.count === "number" ? row.count : 0;
    map.set(key, count);
  }
  return map;
}

export async function getAdminDashboardSummary(
  deps: AdminServiceDependencies = {},
): Promise<AdminDashboardSummary> {
  const db = resolveDb(deps.database);
  const users = getUserCollection(db);
  const doctorProfiles = getDoctorProfileCollection(db);
  const appointments = getAppointmentCollection(db);
  const payments = getPaymentCollection(db);

  const [
    userRoleGroups,
    doctorStatusGroups,
    appointmentStatusGroups,
    paidPaymentGroups,
    recentUsersDocs,
    recentAppointmentDocs,
  ] = await Promise.all([
    users.aggregate([{ $group: { _id: "$role", count: { $sum: 1 } } }]).toArray(),
    doctorProfiles
      .aggregate([{ $group: { _id: "$verificationStatus", count: { $sum: 1 } } }])
      .toArray(),
    appointments
      .aggregate([{ $group: { _id: "$status", count: { $sum: 1 } } }])
      .toArray(),
    payments
      .aggregate([
        { $match: { status: "paid" } },
        {
          $group: {
            _id: null,
            count: { $sum: 1 },
            totalAmount: { $sum: "$amount" },
          },
        },
        { $project: { _id: 0, count: 1, totalAmount: 1 } },
      ])
      .toArray(),
    users
      .find({}, { projection: { passwordHash: 0 } })
      .sort({ createdAt: -1, _id: -1 })
      .limit(RECENT_ITEMS_LIMIT)
      .toArray(),
    appointments
      .find(
        {},
        {
          projection: {
            patientId: 1,
            doctorId: 1,
            appointmentDate: 1,
            startTime: 1,
            endTime: 1,
            status: 1,
            paymentStatus: 1,
            consultationFee: 1,
            createdAt: 1,
          },
        },
      )
      .sort({ createdAt: -1, _id: -1 })
      .limit(RECENT_ITEMS_LIMIT)
      .toArray(),
  ]);

  const roleCounts = toCountMap(userRoleGroups);
  const doctorCounts = toCountMap(doctorStatusGroups);
  const appointmentCounts = toCountMap(appointmentStatusGroups);

  const patients = roleCounts.get("patient") ?? 0;
  const operators = roleCounts.get("operator") ?? 0;
  const admins = roleCounts.get("admin") ?? 0;

  const pendingAppt = appointmentCounts.get("pending") ?? 0;
  const confirmedAppt = appointmentCounts.get("confirmed") ?? 0;
  const inProgressAppt = appointmentCounts.get("in_progress") ?? 0;
  const completedAppt = appointmentCounts.get("completed") ?? 0;
  const cancelledAppt = appointmentCounts.get("cancelled") ?? 0;

  const paidSummary = paidPaymentGroups[0] as
    | { count?: number; totalAmount?: number }
    | undefined;

  return {
    users: {
      total: patients + operators + admins,
      patients,
      operators,
      admins,
    },
    doctors: {
      approved: doctorCounts.get("approved") ?? 0,
      pendingVerification: doctorCounts.get("pending") ?? 0,
      rejected: doctorCounts.get("rejected") ?? 0,
    },
    appointments: {
      total: pendingAppt + confirmedAppt + inProgressAppt + completedAppt + cancelledAppt,
      pending: pendingAppt,
      confirmed: confirmedAppt,
      inProgress: inProgressAppt,
      completed: completedAppt,
      cancelled: cancelledAppt,
    },
    payments: {
      successfulCount: typeof paidSummary?.count === "number" ? paidSummary.count : 0,
      successfulAmount:
        typeof paidSummary?.totalAmount === "number" ? paidSummary.totalAmount : 0,
    },
    recentUsers: recentUsersDocs.map((u) => ({
      id: u._id.toHexString(),
      name: u.name,
      email: u.email,
      role: u.role,
      status: u.status,
      createdAt: u.createdAt,
    })),
    recentAppointments: recentAppointmentDocs.map((a) => ({
      id: a._id.toHexString(),
      patientId: a.patientId.toHexString(),
      doctorId: a.doctorId.toHexString(),
      appointmentDate: a.appointmentDate,
      startTime: a.startTime,
      endTime: a.endTime,
      status: a.status,
      paymentStatus: a.paymentStatus,
      consultationFee: a.consultationFee,
      createdAt: a.createdAt,
    })),
  };
}

export async function listOperators(
  query: ListOperatorsQuery,
  deps: AdminServiceDependencies = {},
): Promise<PaginatedOperatorsResult> {
  const db = resolveDb(deps.database);
  const users = getUserCollection(db);
  const filter: Filter<UserDocument> = { role: "operator" };
  if (query.status) {
    filter.status = query.status;
  }
  if (query.search) {
    const pattern = new RegExp(escapeRegex(query.search), "i");
    filter.$or = [{ name: pattern }, { email: pattern }];
  }

  const skip = (query.page - 1) * query.limit;
  const [total, operatorUsers] = await Promise.all([
    users.countDocuments(filter),
    users
      .find(filter, { projection: { passwordHash: 0 } })
      .sort({ createdAt: -1, _id: -1 })
      .skip(skip)
      .limit(query.limit)
      .toArray(),
  ]);

  const operatorIds = operatorUsers.map((u) => u._id);
  const profileMap = new Map<string, SafeDoctorProfile>();
  if (operatorIds.length > 0) {
    const profiles = await getDoctorProfileCollection(db)
      .find({ userId: { $in: operatorIds } })
      .toArray();
    for (const profile of profiles) {
      profileMap.set(profile.userId.toHexString(), toSafeDoctorProfile(profile));
    }
  }

  return {
    operators: operatorUsers.map((u) => ({
      user: toSafeUser(u),
      doctorProfile: profileMap.get(u._id.toHexString()) ?? null,
    })),
    meta: {
      page: query.page,
      limit: query.limit,
      total,
      totalPages: total === 0 ? 0 : Math.ceil(total / query.limit),
    },
  };
}

export async function getOperatorById(
  operatorId: ObjectId,
  deps: AdminServiceDependencies = {},
): Promise<OperatorSummary> {
  const db = resolveDb(deps.database);
  const user = await getUserCollection(db).findOne(
    { _id: operatorId, role: "operator" },
    { projection: { passwordHash: 0 } },
  );
  if (!user) {
    throw ApiError.notFound("Operator account not found", [
      { field: "id", code: "OPERATOR_NOT_FOUND", message: "Operator account not found" },
    ]);
  }

  const profile = await getDoctorProfileCollection(db).findOne({ userId: operatorId });
  return {
    user: toSafeUser(user),
    doctorProfile: profile ? toSafeDoctorProfile(profile) : null,
  };
}

export async function updateOperatorStatus(
  operatorId: ObjectId,
  status: UserDocument["status"],
  deps: AdminServiceDependencies = {},
): Promise<SafeUser> {
  const db = resolveDb(deps.database);
  const existing = await getUserCollection(db).findOne(
    { _id: operatorId, role: "operator" },
    { projection: { _id: 1, role: 1 } },
  );
  if (!existing) {
    throw ApiError.notFound("Operator account not found", [
      { field: "id", code: "OPERATOR_NOT_FOUND", message: "Operator account not found" },
    ]);
  }
  return updateUserStatus(operatorId, status, { database: db });
}

export async function listDoctorVerifications(
  query: ListPendingVerificationsQuery,
  deps: AdminServiceDependencies = {},
) {
  return listDoctorProfiles(
    {
      page: query.page,
      limit: query.limit,
      verificationStatus: query.verificationStatus,
      specialization: query.specialization,
    },
    { database: deps.database },
  );
}
