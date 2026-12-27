import type { Request, Response } from "express";
import { ApiError } from "../../utils/api-error.js";
import { sendSuccess } from "../../utils/api-response.js";
import { asyncHandler } from "../../utils/async-handler.js";
import {
  getPaymentByIdForActor,
  handleSslCommerzFailureOrCancel,
  initiateSslCommerzPayment,
  listMyPayments,
  verifySslCommerzPayment,
  type PaymentServiceDependencies,
} from "./payment.service.js";
import {
  validateInitiatePaymentInput,
  validateListPaymentsQuery,
  validatePaymentIdParam,
  validateSslCommerzCallbackPayload,
} from "./payment.validation.js";

function requireAuthenticatedUser(request: Request) {
  if (!request.user) {
    throw ApiError.unauthorized("Authentication required");
  }
  return request.user;
}

export function createPaymentControllers(deps: PaymentServiceDependencies = {}) {
  const initiate = asyncHandler(async (request: Request, response: Response) => {
    const user = requireAuthenticatedUser(request);
    const { appointmentId } = validateInitiatePaymentInput(request.body);
    const result = await initiateSslCommerzPayment(user.userId, appointmentId, deps);

    sendSuccess(response, {
      statusCode: 201,
      message: "Payment session initiated",
      data: result,
      meta: null,
    });
  });

  const successCallback = asyncHandler(async (request: Request, response: Response) => {
    const callback = validateSslCommerzCallbackPayload(request.body, true);
    const outcome = await verifySslCommerzPayment(callback, deps);

    sendSuccess(response, {
      statusCode: 200,
      message: outcome.heldForReview
        ? "Payment flagged for manual review"
        : outcome.alreadyProcessed
          ? "Payment already verified"
          : "Payment verified successfully",
      data: outcome,
      meta: null,
    });
  });

  const failCallback = asyncHandler(async (request: Request, response: Response) => {
    const callback = validateSslCommerzCallbackPayload(request.body, false);
    const outcome = await handleSslCommerzFailureOrCancel(callback, "failed", deps);

    sendSuccess(response, {
      statusCode: 200,
      message: "Payment failure recorded",
      data: outcome,
      meta: null,
    });
  });

  const cancelCallback = asyncHandler(async (request: Request, response: Response) => {
    const callback = validateSslCommerzCallbackPayload(request.body, false);
    const outcome = await handleSslCommerzFailureOrCancel(callback, "cancelled", deps);

    sendSuccess(response, {
      statusCode: 200,
      message: "Payment cancellation recorded",
      data: outcome,
      meta: null,
    });
  });

  const ipnCallback = asyncHandler(async (request: Request, response: Response) => {
    const callback = validateSslCommerzCallbackPayload(request.body, false);
    if (callback.status && callback.status.toUpperCase() === "FAILED") {
      const outcome = await handleSslCommerzFailureOrCancel(callback, "failed", deps);
      sendSuccess(response, {
        statusCode: 200,
        message: "IPN failure processed",
        data: outcome,
        meta: null,
      });
      return;
    }
    if (callback.status && callback.status.toUpperCase() === "CANCELLED") {
      const outcome = await handleSslCommerzFailureOrCancel(callback, "cancelled", deps);
      sendSuccess(response, {
        statusCode: 200,
        message: "IPN cancellation processed",
        data: outcome,
        meta: null,
      });
      return;
    }

    const validatedCallback = validateSslCommerzCallbackPayload(request.body, true);
    const outcome = await verifySslCommerzPayment(validatedCallback, deps);

    sendSuccess(response, {
      statusCode: 200,
      message: outcome.heldForReview
        ? "IPN processed; payment held for review"
        : "IPN verified successfully",
      data: outcome,
      meta: null,
    });
  });

  const listMine = asyncHandler(async (request: Request, response: Response) => {
    const user = requireAuthenticatedUser(request);
    const query = validateListPaymentsQuery(request.query as Record<string, unknown>);
    const result = await listMyPayments(user.userId, query, deps);

    sendSuccess(response, {
      statusCode: 200,
      message: "Payments retrieved",
      data: { payments: result.payments },
      meta: result.meta,
    });
  });

  const getById = asyncHandler(async (request: Request, response: Response) => {
    const user = requireAuthenticatedUser(request);
    const paymentId = validatePaymentIdParam(request.params.id);
    const payment = await getPaymentByIdForActor(
      paymentId,
      { userId: user.userId, role: user.role },
      deps,
    );

    sendSuccess(response, {
      statusCode: 200,
      message: "Payment retrieved",
      data: { payment },
      meta: null,
    });
  });

  return {
    initiate,
    successCallback,
    failCallback,
    cancelCallback,
    ipnCallback,
    listMine,
    getById,
  };
}

export const paymentControllers = createPaymentControllers();
