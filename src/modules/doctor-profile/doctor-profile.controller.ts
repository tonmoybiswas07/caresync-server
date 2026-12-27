import type { Request, Response } from "express";
import { ApiError } from "../../utils/api-error.js";
import { sendSuccess } from "../../utils/api-response.js";
import { asyncHandler } from "../../utils/async-handler.js";
import {
  createMyDoctorProfile,
  getDoctorProfileById,
  getMyDoctorProfile,
  listDoctorProfiles,
  submitMyVerification,
  updateDoctorAvailabilityById,
  updateDoctorVerification,
  updateMyAvailability,
  updateMyDoctorProfile,
  type DoctorProfileServiceDependencies,
} from "./doctor-profile.service.js";
import {
  validateAvailabilityInput,
  validateCreateMyDoctorProfileInput,
  validateDoctorProfileIdParam,
  validateListDoctorProfilesQuery,
  validateUpdateMyDoctorProfileInput,
  validateVerificationUpdateInput,
} from "./doctor-profile.validation.js";

function requireAuthenticatedUserId(request: Request) {
  if (!request.user) {
    throw ApiError.unauthorized("Authentication required");
  }
  return request.user.userId;
}

export function createDoctorProfileControllers(
  deps: DoctorProfileServiceDependencies = {},
) {
  const createMine = asyncHandler(async (request: Request, response: Response) => {
    const userId = requireAuthenticatedUserId(request);
    const input = validateCreateMyDoctorProfileInput(request.body);
    const doctorProfile = await createMyDoctorProfile(userId, input, deps);

    sendSuccess(response, {
      statusCode: 201,
      message: "Doctor profile created successfully",
      data: { doctorProfile },
      meta: null,
    });
  });

  const getMine = asyncHandler(async (request: Request, response: Response) => {
    const userId = requireAuthenticatedUserId(request);
    const doctorProfile = await getMyDoctorProfile(userId, deps);

    sendSuccess(response, {
      statusCode: 200,
      message: "Doctor profile retrieved",
      data: { doctorProfile },
      meta: null,
    });
  });

  const updateMine = asyncHandler(async (request: Request, response: Response) => {
    const userId = requireAuthenticatedUserId(request);
    const input = validateUpdateMyDoctorProfileInput(request.body);
    const doctorProfile = await updateMyDoctorProfile(userId, input, deps);

    sendSuccess(response, {
      statusCode: 200,
      message: "Doctor profile updated successfully",
      data: { doctorProfile },
      meta: null,
    });
  });

  const updateMyAvailabilityHandler = asyncHandler(
    async (request: Request, response: Response) => {
      const userId = requireAuthenticatedUserId(request);
      const { isAvailable } = validateAvailabilityInput(request.body);
      const doctorProfile = await updateMyAvailability(userId, isAvailable, deps);

      sendSuccess(response, {
        statusCode: 200,
        message: "Doctor availability updated successfully",
        data: { doctorProfile },
        meta: null,
      });
    },
  );

  const submitVerification = asyncHandler(async (request: Request, response: Response) => {
    const userId = requireAuthenticatedUserId(request);
    const doctorProfile = await submitMyVerification(userId, deps);

    sendSuccess(response, {
      statusCode: 200,
      message: "Doctor profile submitted for verification",
      data: { doctorProfile },
      meta: null,
    });
  });

  const listAll = asyncHandler(async (request: Request, response: Response) => {
    const query = validateListDoctorProfilesQuery(request.query as Record<string, unknown>);
    const result = await listDoctorProfiles(query, deps);

    sendSuccess(response, {
      statusCode: 200,
      message: "Doctor profiles retrieved",
      data: { doctorProfiles: result.doctorProfiles },
      meta: result.meta,
    });
  });

  const getById = asyncHandler(async (request: Request, response: Response) => {
    const profileId = validateDoctorProfileIdParam(request.params.id);
    const doctorProfile = await getDoctorProfileById(profileId, deps);

    sendSuccess(response, {
      statusCode: 200,
      message: "Doctor profile retrieved",
      data: { doctorProfile },
      meta: null,
    });
  });

  const verifyById = asyncHandler(async (request: Request, response: Response) => {
    const profileId = validateDoctorProfileIdParam(request.params.id);
    const { verificationStatus } = validateVerificationUpdateInput(request.body);
    const doctorProfile = await updateDoctorVerification(profileId, verificationStatus, deps);

    sendSuccess(response, {
      statusCode: 200,
      message: `Doctor profile ${verificationStatus} successfully`,
      data: { doctorProfile },
      meta: null,
    });
  });

  const updateAvailabilityById = asyncHandler(async (request: Request, response: Response) => {
    const profileId = validateDoctorProfileIdParam(request.params.id);
    const { isAvailable } = validateAvailabilityInput(request.body);
    const doctorProfile = await updateDoctorAvailabilityById(profileId, isAvailable, deps);

    sendSuccess(response, {
      statusCode: 200,
      message: "Doctor availability updated successfully",
      data: { doctorProfile },
      meta: null,
    });
  });

  return {
    createMine,
    getMine,
    updateMine,
    updateMyAvailabilityHandler,
    submitVerification,
    listAll,
    getById,
    verifyById,
    updateAvailabilityById,
  };
}

export const doctorProfileControllers = createDoctorProfileControllers();
