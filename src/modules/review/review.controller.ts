import type { Request, Response } from "express";
import { ApiError } from "../../utils/api-error.js";
import { sendSuccess } from "../../utils/api-response.js";
import { asyncHandler } from "../../utils/async-handler.js";
import {
  deleteReviewForActor,
  listMyReviews,
  listPublicDoctorReviews,
  submitReview,
  updateMyReview,
  type ReviewServiceDependencies,
} from "./review.service.js";
import {
  validateCreateReviewInput,
  validateListReviewsQuery,
  validateReviewIdParam,
  validateUpdateReviewInput,
} from "./review.validation.js";

function requireAuthenticatedUser(request: Request) {
  if (!request.user) {
    throw ApiError.unauthorized("Authentication required");
  }
  return request.user;
}

export function createReviewControllers(deps: ReviewServiceDependencies = {}) {
  const create = asyncHandler(async (request: Request, response: Response) => {
    const user = requireAuthenticatedUser(request);
    const input = validateCreateReviewInput(request.body);
    const review = await submitReview(user.userId, input, deps);

    sendSuccess(response, {
      statusCode: 201,
      message: "Review submitted successfully",
      data: { review },
      meta: null,
    });
  });

  const listMine = asyncHandler(async (request: Request, response: Response) => {
    const user = requireAuthenticatedUser(request);
    const query = validateListReviewsQuery(request.query as Record<string, unknown>);
    const result = await listMyReviews(user.userId, query, deps);

    sendSuccess(response, {
      statusCode: 200,
      message: "Reviews retrieved",
      data: { reviews: result.reviews },
      meta: result.meta,
    });
  });

  const listPublicByDoctor = asyncHandler(async (request: Request, response: Response) => {
    const doctorId = validateReviewIdParam(request.params.doctorId, "doctorId");
    const query = validateListReviewsQuery(request.query as Record<string, unknown>);
    const result = await listPublicDoctorReviews(doctorId, query, deps);

    sendSuccess(response, {
      statusCode: 200,
      message: "Doctor reviews retrieved",
      data: { reviews: result.reviews },
      meta: result.meta,
    });
  });

  const update = asyncHandler(async (request: Request, response: Response) => {
    const user = requireAuthenticatedUser(request);
    const reviewId = validateReviewIdParam(request.params.id);
    const input = validateUpdateReviewInput(request.body);
    const review = await updateMyReview(reviewId, user.userId, input, deps);

    sendSuccess(response, {
      statusCode: 200,
      message: "Review updated successfully",
      data: { review },
      meta: null,
    });
  });

  const remove = asyncHandler(async (request: Request, response: Response) => {
    const user = requireAuthenticatedUser(request);
    const reviewId = validateReviewIdParam(request.params.id);
    const result = await deleteReviewForActor(
      reviewId,
      { userId: user.userId, role: user.role },
      deps,
    );

    sendSuccess(response, {
      statusCode: 200,
      message: "Review deleted successfully",
      data: result,
      meta: null,
    });
  });

  return { create, listMine, listPublicByDoctor, update, remove };
}

export const reviewControllers = createReviewControllers();
