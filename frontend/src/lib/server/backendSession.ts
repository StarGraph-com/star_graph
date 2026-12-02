import { type NextRequest, NextResponse } from "next/server";
import type { AuthUser } from "@/lib/auth";

/**
 * Server-only helpers shared by the Next.js route handlers that talk to the
 * Nest backend. Session tokens live in httpOnly cookies scoped to /api/auth,
 * so every route that needs the user's session sits under that path.
 */

export type SessionTokens = {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
};

export type SignedIn = { user: AuthUser; session: SessionTokens };
export type CurrentSession = {
  user: AuthUser;
  accessToken: string;
  renewed?: SessionTokens;
};

export const accessCookie = "stargraph_access";
export const refreshCookie = "stargraph_refresh";
export const privateHeaders = { "Cache-Control": "no-store" };
export const unavailable = "Authentication is temporarily unavailable.";

export class AuthError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

export function backendUrl(path: string) {
  const backend = process.env.BACKEND_URL || "http://127.0.0.1:3001";
  return `${backend.replace(/\/+$/, "")}/${path.replace(/^\/+/, "")}`;
}

export async function callBackend(
  action: "login" | "register" | "me" | "refresh" | "logout",
  options: { body?: object; token?: string } = {},
) {
  const headers = new Headers();
  if (options.body) headers.set("Content-Type", "application/json");
  if (options.token) headers.set("Authorization", `Bearer ${options.token}`);

  let response: Response;
  try {
    response = await fetch(backendUrl(`auth/${action}`), {
      method: action === "me" ? "GET" : "POST",
      headers,
      body: options.body && JSON.stringify(options.body),
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(12_000),
    });
  } catch {
    throw new AuthError(503, unavailable);
  }

  if (!response.ok) {
    const body = await response.json().catch(() => null);
    throw new AuthError(
      response.status,
      typeof body?.message === "string" ? body.message : unavailable,
    );
  }
  return response;
}

export function json(body: object, status = 200) {
  return NextResponse.json(body, { status, headers: privateHeaders });
}

export function authErrorResponse(error: unknown) {
  if (error instanceof AuthError) {
    return json({ message: error.message }, error.status);
  }
  return json({ message: unavailable }, 503);
}

export function setSession(
  request: NextRequest,
  response: NextResponse,
  tokens: SessionTokens | null,
) {
  const options = {
    httpOnly: true,
    sameSite: "lax" as const,
    secure: request.nextUrl.protocol === "https:",
    path: "/api/auth",
  };
  response.cookies.set(accessCookie, tokens?.accessToken ?? "", {
    ...options,
    maxAge: tokens?.expiresIn ?? 0,
  });
  response.cookies.set(
    refreshCookie,
    tokens?.refreshToken ?? "",
    tokens ? options : { ...options, maxAge: 0 },
  );
}

export function sessionRejected(error: unknown) {
  return error instanceof AuthError && [401, 403].includes(error.status);
}

export async function currentSession(request: NextRequest): Promise<CurrentSession | null> {
  const accessToken = request.cookies.get(accessCookie)?.value;
  const refreshToken = request.cookies.get(refreshCookie)?.value;

  if (accessToken) {
    try {
      const response = await callBackend("me", { token: accessToken });
      const { user }: { user: AuthUser } = await response.json();
      return { user, accessToken };
    } catch (error) {
      if (!sessionRejected(error)) throw error;
    }
  }

  if (!refreshToken) return null;

  try {
    const response = await callBackend("refresh", { body: { refreshToken } });
    const { user, session }: SignedIn = await response.json();
    return { user, accessToken: session.accessToken, renewed: session };
  } catch (error) {
    if (sessionRejected(error)) return null;
    throw error;
  }
}
