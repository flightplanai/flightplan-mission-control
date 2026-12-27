/**
 * Session helpers for the local-first auth flow.
 * Token storage lives in lib/api.ts (`fmc_token` in localStorage).
 */
import {
  api,
  clearToken,
  getToken,
  setToken,
  UNAUTHORIZED_EVENT,
} from "./api";
import type { AuthResponse, AuthStatus, LoginInput, SetupInput, User } from "./types";

export const USER_STORAGE_KEY = "fmc_user";

export { clearToken, getToken, setToken, UNAUTHORIZED_EVENT };

export function getStoredUser(): User | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(USER_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as User;
    return parsed && typeof parsed.id === "string" && typeof parsed.email === "string" ? parsed : null;
  } catch {
    return null;
  }
}

export function storeUser(user: User | null): void {
  if (typeof window === "undefined") return;
  try {
    if (user) window.localStorage.setItem(USER_STORAGE_KEY, JSON.stringify(user));
    else window.localStorage.removeItem(USER_STORAGE_KEY);
  } catch {
    // Ignore storage failures.
  }
}

export function storeSession(auth: AuthResponse): void {
  if (auth && typeof auth.token === "string") setToken(auth.token);
  if (auth && auth.user) storeUser(auth.user);
}

export function clearSession(): void {
  clearToken();
  storeUser(null);
}

export function getAuthStatus(): Promise<AuthStatus> {
  return api.auth.status();
}

export async function login(input: LoginInput): Promise<AuthResponse> {
  const auth = await api.auth.login(input);
  storeSession(auth);
  return auth;
}

export async function setupAccount(input: SetupInput): Promise<AuthResponse> {
  const auth = await api.auth.setup(input);
  storeSession(auth);
  return auth;
}

export async function fetchCurrentUser(): Promise<User> {
  const { user } = await api.auth.me();
  storeUser(user);
  return user;
}

/** Revokes the server session (best-effort, keepalive) and clears local session, then navigates to `/login`. */
export function logout(redirect = true): void {
  if (getToken()) {
    void api.auth.logout().catch(() => undefined);
  }
  clearSession();
  if (redirect && typeof window !== "undefined") {
    window.location.replace("/login");
  }
}

/** Sanitizes a `?next=` target so redirects stay on this origin. */
export function safeNextPath(raw: string | null | undefined, fallback = "/"): string {
  if (!raw || raw !== raw.trim()) return fallback;
  if (
    !raw.startsWith("/") ||
    raw.startsWith("//") ||
    raw.includes("\\") ||
    /[\u0000-\u001f\u007f]/.test(raw) ||
    raw.startsWith("/login") ||
    raw.startsWith("/setup")
  ) {
    return fallback;
  }

  try {
    const base = new URL("https://mission-control.local");
    const resolved = new URL(raw, base);
    if (
      resolved.origin !== base.origin ||
      !resolved.pathname.startsWith("/") ||
      resolved.pathname.startsWith("//")
    ) {
      return fallback;
    }
    return `${resolved.pathname}${resolved.search}${resolved.hash}`;
  } catch {
    return fallback;
  }
}

export function nextPathFromLocation(): string {
  if (typeof window === "undefined") return "/";
  const params = new URLSearchParams(window.location.search);
  return safeNextPath(params.get("next"), "/");
}

export function redirectToLogin(next?: string): void {
  if (typeof window === "undefined") return;
  const suffix = next && next !== "/" ? `?next=${encodeURIComponent(next)}` : "";
  window.location.replace(`/login${suffix}`);
}
