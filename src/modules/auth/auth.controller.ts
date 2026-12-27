import type { Request, Response } from "express";
import { ApiError } from "../../utils/api-error.js";
import { sendSuccess } from "../../utils/api-response.js";
import { asyncHandler } from "../../utils/async-handler.js";
import {
  getCurrentUser,
  loginUser,
  registerUser,
  type AuthServiceDependencies,
} from "./auth.service.js";
import { validateLoginInput, validateRegisterInput } from "./auth.validation.js";

export function createAuthControllers(deps: AuthServiceDependencies = {}) {
  const register = asyncHandler(async (request: Request, response: Response) => {
    const input = validateRegisterInput(request.body);
    const user = await registerUser(input, deps);

    sendSuccess(response, {
      statusCode: 201,
      message: "Account registered successfully",
      data: { user },
      meta: null,
    });
  });

  const login = asyncHandler(async (request: Request, response: Response) => {
    const input = validateLoginInput(request.body);
    const result = await loginUser(input, deps);

    sendSuccess(response, {
      statusCode: 200,
      message: "Login successful",
      data: result,
      meta: null,
    });
  });

  const me = asyncHandler(async (request: Request, response: Response) => {
    if (!request.user) {
      throw ApiError.unauthorized("Authentication required");
    }
    const user = await getCurrentUser(request.user.userId, deps);

    sendSuccess(response, {
      statusCode: 200,
      message: "Authenticated user retrieved",
      data: { user },
      meta: null,
    });
  });

  /**
   * Stateless JWT logout: the server does not maintain a revocation store yet,
   * so clients must discard the token locally. Already-issued tokens remain
   * accepted until expiration unless a revocation strategy is added later.
   */
  const logout = asyncHandler(async (_request: Request, response: Response) => {
    sendSuccess(response, {
      statusCode: 200,
      message:
        "Logged out on client. Discard your access token; stateless tokens remain valid until expiration.",
      data: { revoked: false },
      meta: null,
    });
  });

  return { register, login, me, logout };
}

export const authControllers = createAuthControllers();
