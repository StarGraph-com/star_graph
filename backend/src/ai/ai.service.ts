import {
  BadGatewayException,
  GatewayTimeoutException,
  HttpException,
  HttpStatus,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import {
  DIAGRAM_RESPONSE_SCHEMA,
  DIAGRAM_SYSTEM_INSTRUCTION,
  buildDiagramUserPrompt,
  validateAndNormalizeDiagram,
} from './ai.schema';
import { GenerateDiagramRequest, GeneratedDiagram } from './ai.types';

const DEFAULT_GEMINI_MODELS = [
  'gemini-3.5-flash',
  'gemini-3.5-flash-lite',
] as const;
// Structured output on gemini-3.5-flash often takes 15-45s. Keep 2x this under the
// Next.js proxy timeout (frontend/src/app/api/ai/generate-diagram/route.ts).
const REQUEST_TIMEOUT_MS = 60_000;

interface GeminiPart {
  text?: unknown;
  thought?: unknown;
}

interface GeminiResponseBody {
  candidates?: Array<{
    finishReason?: unknown;
    content?: {
      parts?: GeminiPart[];
    };
  }>;
  error?: {
    message?: unknown;
  };
}

function isTimeoutError(error: unknown): boolean {
  return (
    error instanceof Error &&
    (error.name === 'TimeoutError' || error.name === 'AbortError')
  );
}

function extractCandidateText(payload: GeminiResponseBody): string | null {
  const parts = payload.candidates?.[0]?.content?.parts;
  if (!Array.isArray(parts)) return null;

  const textChunks: string[] = [];
  for (const part of parts) {
    if (part && part.thought !== true && typeof part.text === 'string') {
      textChunks.push(part.text);
    }
  }
  const joined = textChunks.join('').trim();
  return joined || null;
}

@Injectable()
export class AiService {
  /**
   * Generates and validates a structured StarGraph diagram from a user prompt
   * and optional session/canvas context.
   */
  async generateDiagram(
    input: string | GenerateDiagramRequest,
  ): Promise<GeneratedDiagram> {
    const apiKey = process.env.GEMINI_API_KEY?.trim();
    if (!apiKey) {
      throw new ServiceUnavailableException({
        statusCode: HttpStatus.SERVICE_UNAVAILABLE,
        code: 'AI_NOT_CONFIGURED',
        message:
          'AI diagram generation is not configured. Set GEMINI_API_KEY in backend/.env.',
      });
    }

    const request: GenerateDiagramRequest =
      typeof input === 'string' ? { prompt: input } : input;
    const expandedPrompt = buildDiagramUserPrompt(request);

    const configuredModel = process.env.GEMINI_MODEL?.trim();
    const candidateModels = configuredModel
      ? [configuredModel]
      : [...DEFAULT_GEMINI_MODELS];

    for (let i = 0; i < candidateModels.length; i++) {
      let response: Response;
      try {
        response = await this.requestModel(
          candidateModels[i],
          apiKey,
          expandedPrompt,
        );
      } catch (error) {
        // A stalled primary model gets one try on the fallback before giving up.
        if (
          error instanceof GatewayTimeoutException &&
          i < candidateModels.length - 1
        ) {
          continue;
        }
        throw error;
      }

      if (response.ok) {
        const body = (await response
          .json()
          .catch(() => null)) as GeminiResponseBody | null;

        const rawText = body ? extractCandidateText(body) : null;
        if (!rawText) {
          throw new BadGatewayException({
            statusCode: HttpStatus.BAD_GATEWAY,
            code: 'INVALID_AI_RESPONSE',
            message: 'AI returned an empty response. Please try again.',
          });
        }

        let parsed: unknown;
        try {
          parsed = JSON.parse(rawText);
        } catch {
          throw new BadGatewayException({
            statusCode: HttpStatus.BAD_GATEWAY,
            code: 'INVALID_AI_RESPONSE',
            message: 'AI returned malformed JSON output. Please try again.',
          });
        }

        return validateAndNormalizeDiagram(parsed);
      }

      const hasFallback = i < candidateModels.length - 1;
      // 5xx: overloaded. 404: model retired or not offered to this key.
      if ((response.status >= 500 || response.status === 404) && hasFallback) {
        continue;
      }

      throw this.mapUpstreamError(response.status);
    }

    throw this.mapUpstreamError(HttpStatus.SERVICE_UNAVAILABLE);
  }

  private async requestModel(
    model: string,
    apiKey: string,
    prompt: string,
  ): Promise<Response> {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;

    try {
      return await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': apiKey,
        },
        body: JSON.stringify({
          system_instruction: {
            parts: [{ text: DIAGRAM_SYSTEM_INSTRUCTION }],
          },
          contents: [
            {
              role: 'user',
              parts: [{ text: prompt }],
            },
          ],
          generationConfig: {
            response_mime_type: 'application/json',
            response_schema: DIAGRAM_RESPONSE_SCHEMA,
            temperature: 0.2,
          },
        }),
        redirect: 'error',
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    } catch (error) {
      if (isTimeoutError(error)) {
        throw new GatewayTimeoutException({
          statusCode: HttpStatus.GATEWAY_TIMEOUT,
          code: 'AI_TIMEOUT',
          message:
            'AI diagram generation timed out. Please try again with a simpler prompt.',
        });
      }
      throw new ServiceUnavailableException({
        statusCode: HttpStatus.SERVICE_UNAVAILABLE,
        code: 'AI_UNAVAILABLE',
        message: 'Unable to reach the AI service right now. Please try again.',
      });
    }
  }

  private mapUpstreamError(status: number): HttpException {
    if (status === 429) {
      return new HttpException(
        {
          statusCode: HttpStatus.TOO_MANY_REQUESTS,
          code: 'AI_RATE_LIMITED',
          message:
            'AI rate limit exceeded. Wait a moment and try generating again.',
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    if (status === 401 || status === 403) {
      return new ServiceUnavailableException({
        statusCode: HttpStatus.SERVICE_UNAVAILABLE,
        code: 'AI_AUTH_FAILED',
        message:
          'AI service authentication failed. Check GEMINI_API_KEY configuration.',
      });
    }

    if (status === 400) {
      return new BadGatewayException({
        statusCode: HttpStatus.BAD_GATEWAY,
        code: 'AI_UPSTREAM_ERROR',
        message:
          'AI service rejected the generation request. Try rephrasing your prompt.',
      });
    }

    return new ServiceUnavailableException({
      statusCode: HttpStatus.SERVICE_UNAVAILABLE,
      code: 'AI_UPSTREAM_ERROR',
      message: 'AI service is temporarily unavailable. Please try again.',
    });
  }
}
