/**
 * Best-effort sensitive-content detector shared by payment and notification
 * helpers. It intentionally checks for common secret shapes rather than
 * trying to classify arbitrary prose.
 */
const PRIVATE_KEY_MARKER_PATTERN = /-----BEGIN [A-Z ]*PRIVATE KEY-----/;

/**
 * Matches credential assignments such as `password=hunter2`,
 * `"client_secret": "value"`, `access_token: abc` and `apiKey=...`.
 */
const CREDENTIAL_ASSIGNMENT_PATTERN =
  /\b(?:[a-z0-9]+[\s_-]+){0,6}(?:password|passwd|pwd|passcode|cvv2?|cvc2?|ccv|security[\s_-]?code|pin|api[\s_-]?key|api[\s_-]?secret|client[\s_-]?secret|private[\s_-]?key|secret(?:[\s_-]?key)?|access[\s_-]?token|refresh[\s_-]?token|id[\s_-]?token|session[\s_-]?token|auth[\s_-]?token|token|authorization)\b["'`]?\s*(?:is\b|[:=])\s*["'`]?\S+/i;

const BEARER_TOKEN_PATTERN = /\bBearer\s+[A-Za-z0-9._~+/-]{16,}=*/i;
const JWT_PATTERN = /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/;
const STRIPE_KEY_PATTERN = /\b(?:(?:sk|pk|rk)_(?:live|test)|whsec)_[A-Za-z0-9]{8,}\b/;
const AWS_ACCESS_KEY_PATTERN = /\bAKIA[0-9A-Z]{16}\b/;

// Card numbers are 13-19 digits and start with 3-6 (card networks). Requiring
// a card-network leading digit avoids flagging millisecond epoch timestamps.
const CARD_NUMBER_PATTERN = /(?<!\d)[3-6](?:[ -]?\d){12,18}(?!\d)/g;

function passesLuhnCheck(digits: string): boolean {
  let sum = 0;
  let shouldDouble = false;
  for (let index = digits.length - 1; index >= 0; index -= 1) {
    const digit = digits.charCodeAt(index) - 48;
    let value = digit;
    if (shouldDouble) {
      value *= 2;
      if (value > 9) {
        value -= 9;
      }
    }
    sum += value;
    shouldDouble = !shouldDouble;
  }
  return sum % 10 === 0;
}

/**
 * Returns true when text contains a private key marker, a common credential
 * assignment, a bearer/JWT/provider token, or a Luhn-valid payment card number.
 * Callers decide whether to reject input or drop the value, and must never
 * echo the matched value into logs or error messages.
 */
export function containsSensitiveContent(text: string): boolean {
  if (
    PRIVATE_KEY_MARKER_PATTERN.test(text) ||
    CREDENTIAL_ASSIGNMENT_PATTERN.test(text) ||
    BEARER_TOKEN_PATTERN.test(text) ||
    JWT_PATTERN.test(text) ||
    STRIPE_KEY_PATTERN.test(text) ||
    AWS_ACCESS_KEY_PATTERN.test(text)
  ) {
    return true;
  }

  for (const match of text.matchAll(CARD_NUMBER_PATTERN)) {
    const digits = match[0].replace(/[ -]/g, "");
    if (digits.length >= 13 && digits.length <= 19 && passesLuhnCheck(digits)) {
      return true;
    }
  }
  return false;
}
