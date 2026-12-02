import { type NextRequest, NextResponse } from "next/server";
import {
  accessCookie,
  authErrorResponse,
  callBackend,
  currentSession,
  json,
  privateHeaders,
  refreshCookie,
  sessionRejected,
  setSession,
  type CurrentSession,
  type SignedIn,
} from "@/lib/server/backendSession";

type Registration = SignedIn | { user: null; session: null; message: string };

export async function GET(request: NextRequest) {
  try {
    const auth = await currentSession(request);
    const response = json({ user: auth?.user ?? null });
    if (auth?.renewed) {
      setSession(request, response, auth.renewed);
    } else if (!auth && (request.cookies.has(accessCookie) || request.cookies.has(refreshCookie))) {
      setSession(request, response, null);
    }
    return response;
  } catch (error) {
    return authErrorResponse(error);
  }
}

export async function POST(request: NextRequest) {
  if (request.headers.get("content-type")?.split(";")[0].trim() !== "application/json") {
    return json({ message: "Send authentication details as JSON." }, 415);
  }
  const { action, email, password } = (await request.json().catch(() => null)) ?? {};
  if (action !== "login" && action !== "register") {
    return json({ message: "Choose sign in or registration." }, 400);
  }

  try {
    const upstream = await callBackend(action, { body: { email, password } });
    const result: Registration = await upstream.json();
    const response = json(
      { user: result.user, message: "message" in result ? result.message : undefined },
      upstream.status,
    );
    if (result.session) setSession(request, response, result.session);
    return response;
  } catch (error) {
    return authErrorResponse(error);
  }
}

export async function DELETE(request: NextRequest) {
  let auth: CurrentSession | null = null;
  try {
    auth = await currentSession(request);
    if (auth) await callBackend("logout", { token: auth.accessToken });
  } catch (error) {
    if (!sessionRejected(error)) {
      const response = authErrorResponse(error);
      if (auth?.renewed) setSession(request, response, auth.renewed);
      return response;
    }
  }

  const response = new NextResponse(null, { status: 204, headers: privateHeaders });
  setSession(request, response, null);
  return response;
}
