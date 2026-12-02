import { type NextRequest, NextResponse } from "next/server";

const PRIVATE_HEADERS = { "Cache-Control": "no-store" };
// Covers the backend's primary + fallback Gemini calls (60s each).
const REQUEST_TIMEOUT_MS = 130_000;

function json(body: object, status = 200) {
  return NextResponse.json(body, { status, headers: PRIVATE_HEADERS });
}

function isTimeoutError(error: unknown): boolean {
  return (
    error instanceof Error &&
    (error.name === "TimeoutError" || error.name === "AbortError")
  );
}

export async function POST(request: NextRequest) {
  const contentType = request.headers.get("content-type")?.split(";")[0].trim();
  if (contentType !== "application/json") {
    return json(
      { code: "UNSUPPORTED_MEDIA_TYPE", message: "Send request body as JSON." },
      415,
    );
  }

  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  const prompt = typeof body?.prompt === "string" ? body.prompt.trim() : "";
  if (!prompt) {
    return json(
      { code: "INVALID_PROMPT", message: "Enter a prompt to generate a diagram." },
      400,
    );
  }

  const forwardBody: Record<string, unknown> = { prompt };
  if (body?.mode === "update" || body?.mode === "replace") {
    forwardBody.mode = body.mode;
  }
  if (body?.currentDiagram && typeof body.currentDiagram === "object") {
    forwardBody.currentDiagram = body.currentDiagram;
  }
  if (Array.isArray(body?.promptHistory)) {
    forwardBody.promptHistory = body.promptHistory;
  }

  const backend = (process.env.BACKEND_URL || "http://127.0.0.1:3001").replace(
    /\/+$/,
    "",
  );

  let upstream: Response;
  try {
    upstream = await fetch(`${backend}/ai/generate-diagram`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(forwardBody),
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch (error) {
    if (isTimeoutError(error)) {
      return json(
        {
          code: "AI_TIMEOUT",
          message: "AI diagram generation timed out. Please try again.",
        },
        504,
      );
    }
    return json(
      {
        code: "AI_UNAVAILABLE",
        message:
          "AI service is temporarily unavailable. Check that the backend server is running.",
      },
      503,
    );
  }

  const payload = (await upstream.json().catch(() => null)) as Record<
    string,
    unknown
  > | null;

  if (!upstream.ok) {
    const message =
      typeof payload?.message === "string"
        ? payload.message
        : "Failed to generate diagram. Please try again.";
    const code =
      typeof payload?.code === "string" ? payload.code : "AI_GENERATION_FAILED";
    return json({ code, message }, upstream.status);
  }

  if (!payload || !payload.diagram) {
    return json(
      {
        code: "INVALID_AI_RESPONSE",
        message: "Received an invalid diagram response from the backend.",
      },
      502,
    );
  }

  return json({ diagram: payload.diagram }, 200);
}
