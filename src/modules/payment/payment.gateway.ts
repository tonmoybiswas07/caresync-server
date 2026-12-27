import { env } from "../../config/env.js";
import { ApiError } from "../../utils/api-error.js";

export const SSLCOMMERZ_SANDBOX_HOST = "sandbox.sslcommerz.com";
const GATEWAY_TIMEOUT_MS = 10_000;

export interface SslCommerzConfig {
  storeId: string;
  storePassword: string;
  baseUrl: string;
  clientUrl: string;
  serverUrl: string;
}

export interface SslCommerzSessionRequest {
  tranId: string;
  amount: number;
  currency: string;
  customerName: string;
  customerEmail: string;
  productName: string;
}

export interface SslCommerzSessionResult {
  gatewayPageUrl: string;
  sessionKey: string | null;
  status: string;
}

export interface SslCommerzValidationResult {
  status: string;
  tranId: string;
  valId: string;
  amount: number;
  currency: string;
  storeId: string | null;
  bankTranId: string | null;
  cardType: string | null;
  riskLevel: string | null;
  riskTitle: string | null;
}

export interface SslCommerzGatewayClient {
  createSession(input: SslCommerzSessionRequest): Promise<SslCommerzSessionResult>;
  validateTransaction(valId: string): Promise<SslCommerzValidationResult>;
}

/**
 * Resolves and validates SSLCommerz Sandbox configuration from server env.
 * Enforces HTTPS and sandbox host to prevent accidental live URL usage.
 */
export function resolveSslCommerzConfig(
  overrides: Partial<SslCommerzConfig> = {},
): SslCommerzConfig {
  const storeId = overrides.storeId ?? env.sslcommerzStoreId;
  const storePassword = overrides.storePassword ?? env.sslcommerzStorePassword;
  const baseUrl = (overrides.baseUrl ?? env.sslcommerzBaseUrl).replace(/\/+$/, "");
  const clientUrl = (overrides.clientUrl ?? env.clientUrl).replace(/\/+$/, "");
  const serverUrl = (overrides.serverUrl ?? env.serverUrl).replace(/\/+$/, "");

  if (!storeId || !storePassword) {
    throw ApiError.internal("SSLCommerz sandbox credentials are not configured");
  }

  let parsedBase: URL;
  try {
    parsedBase = new URL(baseUrl);
  } catch {
    throw ApiError.internal("Invalid SSLCommerz base URL configuration");
  }

  if (parsedBase.protocol !== "https:" || parsedBase.hostname !== SSLCOMMERZ_SANDBOX_HOST) {
    throw ApiError.internal(
      `Only HTTPS SSLCommerz Sandbox (${SSLCOMMERZ_SANDBOX_HOST}) is permitted`,
    );
  }

  return { storeId, storePassword, baseUrl, clientUrl, serverUrl };
}

function isValidSandboxCheckoutUrl(rawUrl: unknown): rawUrl is string {
  if (typeof rawUrl !== "string" || rawUrl.trim().length === 0) {
    return false;
  }
  try {
    const parsed = new URL(rawUrl);
    return (
      parsed.protocol === "https:" &&
      (parsed.hostname === SSLCOMMERZ_SANDBOX_HOST ||
        parsed.hostname.endsWith(`.${SSLCOMMERZ_SANDBOX_HOST}`))
    );
  } catch {
    return false;
  }
}

export function createSslCommerzGatewayClient(
  configOverrides: Partial<SslCommerzConfig> = {},
  fetchImpl: typeof fetch = fetch,
): SslCommerzGatewayClient {
  return {
    async createSession(input) {
      const config = resolveSslCommerzConfig(configOverrides);
      const endpoint = `${config.baseUrl}/gwprocess/v4/api.php`;

      const form = new URLSearchParams({
        store_id: config.storeId,
        store_passwd: config.storePassword,
        total_amount: input.amount.toFixed(2),
        currency: input.currency,
        tran_id: input.tranId,
        success_url: `${config.serverUrl}/api/v1/payments/success`,
        fail_url: `${config.serverUrl}/api/v1/payments/fail`,
        cancel_url: `${config.serverUrl}/api/v1/payments/cancel`,
        ipn_url: `${config.serverUrl}/api/v1/payments/ipn`,
        shipping_method: "NO",
        product_name: input.productName,
        product_category: "Healthcare",
        product_profile: "non-physical-goods",
        cus_name: input.customerName,
        cus_email: input.customerEmail,
        cus_add1: "N/A",
        cus_city: "Dhaka",
        cus_country: "Bangladesh",
        cus_phone: "01700000000",
      });

      let response: Response;
      try {
        response = await fetchImpl(endpoint, {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body: form.toString(),
          signal: AbortSignal.timeout(GATEWAY_TIMEOUT_MS),
        });
      } catch {
        throw new ApiError(502, "Unable to reach SSLCommerz payment gateway");
      }

      if (!response.ok) {
        throw new ApiError(502, "SSLCommerz gateway returned an error response");
      }

      let payload: Record<string, unknown>;
      try {
        payload = (await response.json()) as Record<string, unknown>;
      } catch {
        throw new ApiError(502, "Invalid response received from SSLCommerz gateway");
      }

      const status = typeof payload.status === "string" ? payload.status.toUpperCase() : "";
      if (status !== "SUCCESS" || !isValidSandboxCheckoutUrl(payload.GatewayPageURL)) {
        throw new ApiError(502, "SSLCommerz failed to create a valid sandbox checkout session");
      }

      return {
        gatewayPageUrl: payload.GatewayPageURL,
        sessionKey: typeof payload.sessionkey === "string" ? payload.sessionkey : null,
        status,
      };
    },

    async validateTransaction(valId) {
      const config = resolveSslCommerzConfig(configOverrides);
      const url = new URL(`${config.baseUrl}/validator/api/validationserverAPI.php`);
      url.searchParams.set("val_id", valId);
      url.searchParams.set("store_id", config.storeId);
      url.searchParams.set("store_passwd", config.storePassword);
      url.searchParams.set("format", "json");

      let response: Response;
      try {
        response = await fetchImpl(url.toString(), {
          method: "GET",
          signal: AbortSignal.timeout(GATEWAY_TIMEOUT_MS),
        });
      } catch {
        throw new ApiError(502, "Unable to verify payment with SSLCommerz validation server");
      }

      if (!response.ok) {
        throw new ApiError(502, "SSLCommerz validation server returned an error response");
      }

      let payload: Record<string, unknown>;
      try {
        payload = (await response.json()) as Record<string, unknown>;
      } catch {
        throw new ApiError(502, "Invalid response from SSLCommerz validation server");
      }

      const parsedAmount = Number(payload.amount);
      if (
        typeof payload.status !== "string" ||
        typeof payload.tran_id !== "string" ||
        !Number.isFinite(parsedAmount)
      ) {
        throw new ApiError(502, "Malformed SSLCommerz validation payload");
      }

      return {
        status: payload.status.toUpperCase(),
        tranId: payload.tran_id.trim(),
        valId: typeof payload.val_id === "string" ? payload.val_id.trim() : valId,
        amount: parsedAmount,
        currency: typeof payload.currency === "string" ? payload.currency.trim().toUpperCase() : "",
        storeId: typeof payload.store_id === "string" ? payload.store_id.trim() : null,
        bankTranId: typeof payload.bank_tran_id === "string" ? payload.bank_tran_id.trim() : null,
        cardType: typeof payload.card_type === "string" ? payload.card_type.trim() : null,
        riskLevel:
          payload.risk_level !== undefined && payload.risk_level !== null
            ? String(payload.risk_level).trim()
            : null,
        riskTitle: typeof payload.risk_title === "string" ? payload.risk_title.trim() : null,
      };
    },
  };
}
