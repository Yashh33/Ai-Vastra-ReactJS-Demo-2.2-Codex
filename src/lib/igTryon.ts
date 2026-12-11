// Public Instagram try-on page (/t/<code>): calls to the backend's /ig-tryon/* endpoints.
// No login and no Supabase: the 8-character code in the link is the only key.
// Every backend error is {"detail": "<text to show>", "error_code": "<code>"}.

import { APP_ENV } from "./env";

export const GENERIC_ERROR = "Something went wrong, please try again in a minute.";

export type PostStatus = "preparing" | "ready" | "failed";

export type IgSession = {
  shop_name: string | null;
  shop_logo_url: string | null;
  allowed_cities: string[];
  piece_type: string | null;
  post_status: PostStatus;
  /** The shop's own photo of the piece (shown first on step 2). Missing on older backends. */
  piece_image_url?: string | null;
  /** AI model image; may be null now. Fallback when there is no shop photo. */
  model_image_url: string | null;
  store_address: string | null;
  store_maps_url: string | null;
  voucher_text: string | null;
  city: string | null;
  status: string | null;
  error: string | null;
  tryon_sent: boolean;
  expires_at: string | null;
};

export type CityResult =
  | { allowed: true }
  | { allowed: false; store_address?: string | null; store_maps_url?: string | null };

export type TryOnStatus = { status: string | null; error: string | null };

export class IgTryonError extends Error {
  readonly status: number | null;
  readonly code: string | null;

  constructor(message: string, status: number | null, code: string | null) {
    super(message);
    this.name = "IgTryonError";
    this.status = status;
    this.code = code;
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${APP_ENV.apiBaseUrl}/ig-tryon${path}`, { ...init, credentials: "omit" });
  } catch {
    throw new IgTryonError(GENERIC_ERROR, null, null); // backend down or no network
  }

  let body: unknown = null;
  try {
    const text = await response.text();
    body = text ? JSON.parse(text) : null;
  } catch {
    body = null; // e.g. an HTML error page from the host while the backend is down
  }

  if (!response.ok) {
    const payload = body && typeof body === "object" ? (body as { detail?: unknown; error_code?: unknown }) : {};
    const code = typeof payload.error_code === "string" ? payload.error_code : null;
    const detail = typeof payload.detail === "string" && payload.detail.trim() ? payload.detail : null;
    // Only the backend's own friendly errors carry an error_code; anything else gets the generic text.
    throw new IgTryonError(code && detail ? detail : GENERIC_ERROR, response.status, code);
  }
  if (body === null || typeof body !== "object") throw new IgTryonError(GENERIC_ERROR, response.status, null);
  return body as T;
}

const sessionPath = (code: string) => `/session/${encodeURIComponent(code)}`;

export function getSession(code: string): Promise<IgSession> {
  return request<IgSession>(sessionPath(code));
}

export function setCity(code: string, city: string): Promise<CityResult> {
  return request<CityResult>(`${sessionPath(code)}/city`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ city })
  });
}

export function submitTryOn(
  code: string,
  input: { selfie: Blob; phoneDigits: string; consentText: string }
): Promise<{ status: string }> {
  const form = new FormData();
  form.append("selfie", input.selfie, "selfie.jpg");
  form.append("phone", `+91${input.phoneDigits}`);
  form.append("consent", "true");
  form.append("consent_text", input.consentText);
  return request<{ status: string }>(`${sessionPath(code)}/submit`, { method: "POST", body: form });
}

export function getStatus(code: string): Promise<TryOnStatus> {
  return request<TryOnStatus>(`${sessionPath(code)}/status`);
}

// ---------------------------------------------------------------- texts

/** Message for an error from any call. Some codes get our own wording; else the backend's text. */
export function errorMessage(err: unknown): string {
  if (!(err instanceof IgTryonError)) return GENERIC_ERROR;
  switch (err.code) {
    case "not_found":
      return "This link isn't valid.";
    case "expired":
      return "This link has expired. Comment on the post again to get a new one.";
    case "daily_limit":
      // The backend's own text names the limit (e.g. "...limit of 3 try-ons..."); ours only if it sent none.
      return err.message && err.message !== GENERIC_ERROR
        ? err.message
        : "You've reached today's limit for try-ons. Please try again tomorrow.";
    case "rate_limited":
      return "Too many requests, please wait a minute and try again.";
    default:
      return err.message || GENERIC_ERROR;
  }
}

/** Codes a try-on can end with after it was submitted (session status "failed"). */
export function failureMessage(code: string | null): string {
  switch (code) {
    case "not_on_whatsapp":
      return "Please check your WhatsApp number. Comment on the post again to get a new link.";
    case "piece_unavailable":
      return "This piece isn't available for try-on right now.";
    default:
      return "Something went wrong creating your look. Please comment on the post again to get a new link.";
  }
}

export const POST_SUBMIT_FAILURES = new Set([
  "not_on_whatsapp",
  "piece_unavailable",
  "ai_busy",
  "ai_blocked",
  "ai_no_image",
  "ai_failed",
  "whatsapp_failed",
  "timeout",
  "internal",
  "charge_failed"
]);

// ---------------------------------------------------------------- phone and city

/** What the customer typed (or pasted) -> at most 10 local digits. */
export function cleanPhoneInput(raw: string): string {
  let digits = raw.replace(/\D/g, "");
  if (digits.length > 10 && digits.startsWith("91")) digits = digits.slice(2);
  else if (digits.length > 10 && digits.startsWith("0")) digits = digits.slice(1);
  return digits.slice(0, 10);
}

export function isValidIndianMobile(digits: string): boolean {
  return /^[6-9]\d{9}$/.test(digits);
}

/** "9876543210" -> "+91 98xxx xx210" */
export function maskPhone(digits: string): string {
  return `+91 ${digits.slice(0, 2)}xxx xx${digits.slice(7)}`;
}

export function isAllowedCity(city: string | null, allowed: string[]): boolean {
  const key = (city ?? "").trim().toLowerCase();
  return !!key && key !== "other" && allowed.some((name) => name.trim().toLowerCase() === key);
}

export function consentText(shopName: string): string {
  return (
    `I agree to receive my try-on image and offers from ${shopName} on WhatsApp. ` +
    "My photo is used only to create this try-on and is deleted right after."
  );
}
