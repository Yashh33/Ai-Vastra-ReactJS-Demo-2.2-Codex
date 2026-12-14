// The shop's own "Instagram" tab: calls to the backend's /shop/instagram/* endpoints, with the
// same shop login (Bearer token) as every other shop call. Every endpoint answers 403 while the
// shop's Instagram switch (me.ig_enabled) is off, so nothing here runs unless it is on.

import { useInfiniteQuery, useQuery } from "@tanstack/react-query";

import { apiFetch } from "./api";
import { ApiError, CONNECTION_MESSAGE, GENERIC_ERROR_MESSAGE } from "./apiError";
import { useAuth } from "./auth";

export type IgConnection = {
  connected: boolean;
  ig_username: string | null;
  profile_picture_url?: string | null; // not sent by the backend yet: the tab shows a letter instead
  connected_at: string | null;
  token_expired: boolean;
  configured: boolean;
};

export type IgPost = {
  id: string;
  posted_at: string | null;
  media_type: string; // "Reel" | "Photo" | "Carousel" | "Post"
  display_url: string | null;
  permalink: string | null;
  status: "live" | "off";
  piece_photo_url: string | null;
  offer_text: string | null;
  valid_days: number;
  piece_type: string;
  tryons_sent_count: number;
  leads_count: number;
  held_comments_count: number;
};

type IgPostsPage = {
  page: number;
  has_more: boolean;
  off_count: number | null;
  posts: IgPost[];
};

export type IgLead = {
  id: string;
  created_at: string | null;
  phone_number: string | null;
  city: string | null;
  voucher_code: string | null;
  post_id: string | null;
  post_display_url: string | null;
  post_permalink: string | null;
};

type IgLeadsPage = {
  page: number;
  has_more: boolean;
  leads_last_7_days: number;
  tryons_sent_last_7_days: number;
  leads: IgLead[];
};

export const IG_STATUS_KEY = ["ig-shop", "status"] as const;
export const IG_POSTS_KEY = ["ig-shop", "posts"] as const;
export const IG_LEADS_KEY = ["ig-shop", "leads"] as const;

export const VALID_DAY_CHOICES = [3, 7, 15] as const;
export const OFFER_MAX_CHARS = 60;

export function useIgConnection(enabled: boolean) {
  const { accessToken } = useAuth();
  return useQuery({
    queryKey: IG_STATUS_KEY,
    queryFn: () => apiFetch<IgConnection>("/shop/instagram/status", accessToken as string, { method: "GET" }),
    enabled: enabled && !!accessToken
  });
}

/** Newest first, 20 a page. Also feeds the red "off" badge on the Instagram tab (page 1's off_count). */
export function useIgPosts(enabled: boolean) {
  const { accessToken } = useAuth();
  return useInfiniteQuery({
    queryKey: IG_POSTS_KEY,
    queryFn: ({ pageParam }) =>
      apiFetch<IgPostsPage>(`/shop/instagram/posts?page=${pageParam}`, accessToken as string, { method: "GET" }),
    initialPageParam: 1,
    getNextPageParam: (last) => (last.has_more ? last.page + 1 : undefined),
    enabled: enabled && !!accessToken,
    staleTime: 60_000 // the listing re-reads expired Instagram pictures: not on every tab change
  });
}

/** Newest first, 50 a page, plus the 7-day counts. */
export function useIgLeads(enabled: boolean) {
  const { accessToken } = useAuth();
  return useInfiniteQuery({
    queryKey: IG_LEADS_KEY,
    queryFn: ({ pageParam }) =>
      apiFetch<IgLeadsPage>(`/shop/instagram/leads?page=${pageParam}`, accessToken as string, { method: "GET" }),
    initialPageParam: 1,
    getNextPageParam: (last) => (last.has_more ? last.page + 1 : undefined),
    enabled: enabled && !!accessToken,
    staleTime: 30_000
  });
}

export function getConnectUrl(accessToken: string) {
  return apiFetch<{ authorize_url: string }>("/shop/instagram/connect-url", accessToken, { method: "POST" });
}

export function refreshPosts(accessToken: string) {
  return apiFetch<{ fetched: number; created: number; updated: number }>("/shop/instagram/posts/refresh", accessToken, {
    method: "POST"
  });
}

/** photo: a new piece photo (required while the post is off); omitted = keep the current one. */
export function setupPost(
  accessToken: string,
  postId: string,
  input: { photo: Blob | null; offerText: string; validDays: number }
) {
  const form = new FormData();
  if (input.photo) form.append("photo", input.photo, "piece.jpg");
  form.append("offer_text", input.offerText);
  form.append("valid_days", String(input.validDays));
  return apiFetch<IgPost>(`/shop/instagram/posts/${encodeURIComponent(postId)}/setup`, accessToken, {
    method: "POST",
    body: form
  });
}

// ---------------------------------------------------------------- texts

/** The backend's own friendly text (its "detail"), else a generic one. */
export function igErrorMessage(err: unknown): string {
  if (err instanceof ApiError) {
    if (err.noResponse) return CONNECTION_MESSAGE;
    const text = err.message.trim();
    if (err.status !== 422 && text && !text.startsWith("HTTP ") && !text.includes("[object")) return text;
    return GENERIC_ERROR_MESSAGE;
  }
  if (err instanceof Error && err.message) return err.message; // e.g. the photo could not be read
  return GENERIC_ERROR_MESSAGE;
}

const CONNECT_ERRORS: Record<string, string> = {
  denied: "Instagram login was cancelled.",
  not_configured: "Instagram connect is not available yet. Please contact MyTryonAi.",
  invalid_state: "This connect link is not valid. Please try again.",
  expired_state: "This connect link expired. Please try again.",
  state_used: "This connect link was already used. Please try again.",
  linked_to_other_shop: "This Instagram account is already linked to another shop.",
  webhook_subscribe_failed: "Connected, but Instagram notifications could not be switched on. Please connect again."
};

export function connectErrorMessage(reason: string): string {
  return CONNECT_ERRORS[reason] ?? "Instagram could not be connected. Please try again.";
}

const TIME = new Intl.DateTimeFormat("en-IN", { hour: "numeric", minute: "2-digit", hour12: true });
const DAY = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short" });
const DAY_YEAR = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", year: "numeric" });

/** "Today, 9:02 pm" / "Yesterday, 9:02 pm" / "12 Dec, 9:02 pm" / "12 Dec 2025, 9:02 pm". */
export function formatWhen(value: string | null | undefined, now = new Date()): string {
  if (!value) return "";
  const when = new Date(value);
  if (Number.isNaN(when.getTime())) return "";
  const time = TIME.format(when).replace(/\s?(AM|PM)$/i, (m) => m.toLowerCase());
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const dayMs = 24 * 60 * 60 * 1000;
  if (when.getTime() >= startOfToday) return `Today, ${time}`;
  if (when.getTime() >= startOfToday - dayMs) return `Yesterday, ${time}`;
  const day = when.getFullYear() === now.getFullYear() ? DAY.format(when) : DAY_YEAR.format(when);
  return `${day}, ${time}`;
}

/** Digits with the country code, for wa.me (10-digit Indian numbers get 91 in front). */
export function phoneDigits(phone: string | null | undefined): string {
  const digits = (phone ?? "").replace(/\D/g, "");
  return digits.length === 10 ? `91${digits}` : digits;
}

/** "+919825012412" -> "+91 98250 12412" (other numbers: "+" and the digits). */
export function formatPhone(phone: string | null | undefined): string {
  const digits = phoneDigits(phone);
  if (!digits) return "";
  if (digits.length === 12 && digits.startsWith("91")) return `+91 ${digits.slice(2, 7)} ${digits.slice(7)}`;
  return `+${digits}`;
}

export function plural(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`;
}

// The offer of the shop's most recently set-up post, to prefill the next one (this device).
const LAST_OFFER_KEY = "mt.igLastOffer";

export function rememberLastOffer(shopId: string | undefined, offer: string) {
  if (!shopId) return;
  try {
    window.localStorage.setItem(`${LAST_OFFER_KEY}.${shopId}`, offer);
  } catch {
    // private mode / storage full: the fallback below is fine
  }
}

export function readLastOffer(shopId: string | undefined): string | null {
  if (!shopId) return null;
  try {
    return window.localStorage.getItem(`${LAST_OFFER_KEY}.${shopId}`);
  } catch {
    return null;
  }
}
