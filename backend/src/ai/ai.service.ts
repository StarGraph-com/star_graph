import { Injectable, Logger } from '@nestjs/common';
import { AiException } from './ai.errors';
import { layoutDiagram, type LaidOutDiagram } from './diagram.layout';
import {
  AI_DIAGRAM_TYPES,
  DiagramValidationError,
  GEMINI_RESPONSE_SCHEMA,
  LIMITS,
  validateAiDiagram,
  type AiDiagramType,
} from './diagram.schema';

const GEMINI_ENDPOINT =
  'https://generativelanguage.googleapis.com/v1beta/models';
// In testing (Nov 2026) gemini-3.5-flash answered reliably in 12-45s, while
// gemini-3.8-flash was often overloaded (503) or stalled until timeout.
const DEFAULT_MODEL = 'gemini-3.5-flash';
// Tried once when the primary model is overloaded, stalled or retired. Set GEMINI_FALLBACK_MODEL="" to disable.
const DEFAULT_FALLBACK_MODEL = 'gemini-3.8-flash';
const DEFAULT_TIMEOUT_MS = 90_000;
// Whole-request budget across retries and fallback; keep it under the Next.js proxy's 200s.
const DEFAULT_TOTAL_TIMEOUT_MS = 180_000;
const MIN_CALL_MS = 5_000;
const MODEL_NAME = /^[A-Za-z0-9._-]+$/;
const DEFAULT_REQUESTS_PER_MINUTE = 10;
const MAX_ATTEMPTS = 2;

export const PROMPT_LIMITS = { min: 3, max: 2000 } as const;

export interface GenerateDiagramInput {
  userId: string;
  prompt: string;
  diagramType?: AiDiagramType;
}

export interface GenerateDiagramResult {
  diagram: LaidOutDiagram;
  model: string;
}

const SYSTEM_INSTRUCTION = `You are Stargraph's diagram generator. Turn the user's description into one diagram that matches the JSON schema exactly.

Rules:
- Use at most ${LIMITS.nodes} nodes and ${LIMITS.edges} edges. Prefer 5-25 nodes unless the request needs more.
- Node ids are short snake_case words, unique within the diagram. Every edge source and target must be an existing node id. Never connect a node to itself.
- Labels are concise (under 60 characters) and written for the diagram reader.
- Pick node types and edge kinds that suit the diagramType:
  * flowchart (also activity diagrams, user journeys, process flows): flowchart_start_end for the first and last steps, flowchart_process for actions, flowchart_decision for branches (label outgoing edges, e.g. "Yes"/"No"), flowchart_io for user input/output, flowchart_document, flowchart_database. Edges use kind "flow". direction TB.
  * uml_class: uml_class, uml_interface, uml_enum with attributes like "- email: String" and methods like "+ login(): Session". Edge kinds: inheritance (source = subclass, target = parent), realization, association, aggregation, composition (source = whole), dependency. Use sourceLabel/targetLabel for multiplicities. direction TB.
  * uml_usecase: uml_actor for actors, uml_usecase for use cases. Edges: association (actor to use case), include, extend. direction LR.
  * erd: erd_entity with erdAttributes (mark isPk / isFk). Edges: one_to_one, one_to_many (source = "one" side), many_to_many. direction LR.
  * architecture: arch_user, arch_service, arch_server, arch_database, arch_queue, arch_cloud. Edges: flow (requests or data), dependency. Label edges with the protocol or purpose when useful. direction LR.
  * general: rect, rounded_rect, ellipse, note with flow or association edges.
- Only fill attributes/methods/stereotype for uml_class, uml_interface and uml_enum nodes, and erdAttributes for erd_entity nodes.
- Do not include coordinates: Stargraph lays the diagram out itself.
- If the request is not about a diagram, still produce the closest reasonable diagram of what was described.`;

type GeminiPart = { text?: string; thought?: boolean };
type GeminiResponse = {
  candidates?: Array<{
    content?: { parts?: GeminiPart[] };
    finishReason?: string;
  }>;
  promptFeedback?: { blockReason?: string };
};

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object'
    ? (value as Record<string, unknown>)
    : {};
}

function positiveInt(value: string | undefined, fallback: number) {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

/** Reads `retryDelay: "17s"` from a Google RPC error body, if present. */
function retryDelaySeconds(body: unknown): number | undefined {
  const details = asRecord(asRecord(body).error).details;
  if (!Array.isArray(details)) return undefined;
  for (const detail of details) {
    const delay = asRecord(detail).retryDelay;
    const match =
      typeof delay === 'string' ? /^(\d+(?:\.\d+)?)s$/.exec(delay) : null;
    if (match) return Math.ceil(Number(match[1]));
  }
  return undefined;
}

class InvalidModelOutput extends Error {}

/** An upstream failure that another model might not have (overload, retired model). */
class ModelUnavailable extends Error {
  constructor(readonly exception: AiException) {
    super(exception.message);
  }
}

@Injectable()
export class AiService {
  private readonly logger = new Logger(AiService.name);
  private readonly recentRequests = new Map<string, number[]>();

  async generateDiagram(
    input: GenerateDiagramInput,
  ): Promise<GenerateDiagramResult> {
    const apiKey = process.env.GEMINI_API_KEY?.trim();
    if (!apiKey) throw new AiException('AI_NOT_CONFIGURED');
    this.enforceUserRateLimit(input.userId);

    const primary = process.env.GEMINI_MODEL?.trim() || DEFAULT_MODEL;
    const fallback = (
      process.env.GEMINI_FALLBACK_MODEL ?? DEFAULT_FALLBACK_MODEL
    ).trim();
    const models = [primary, fallback].filter(
      (m, i, all) => m && all.indexOf(m) === i,
    );
    if (!models.every((m) => MODEL_NAME.test(m))) {
      throw new AiException('AI_NOT_CONFIGURED');
    }

    const userText = input.diagramType
      ? `Preferred diagramType: ${input.diagramType}\n\nDiagram request:\n${input.prompt}`
      : `Diagram request:\n${input.prompt}`;

    const deadline =
      Date.now() +
      positiveInt(
        process.env.GEMINI_TOTAL_TIMEOUT_MS,
        DEFAULT_TOTAL_TIMEOUT_MS,
      );
    let lastIssue = '';
    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
      const { text, model } = await this.callWithFallback(
        apiKey,
        models,
        userText,
        deadline,
      );
      try {
        let parsed: unknown;
        try {
          parsed = JSON.parse(text);
        } catch {
          throw new InvalidModelOutput('response is not valid JSON');
        }
        const diagram = validateAiDiagram(parsed);
        return { diagram: layoutDiagram(diagram), model };
      } catch (error) {
        if (!(
          error instanceof InvalidModelOutput ||
          error instanceof DiagramValidationError
        )) {
          throw error;
        }
        lastIssue = error.message;
        this.logger.warn(
          `Gemini output rejected (attempt ${attempt}): ${error.message}`,
        );
      }
    }
    this.logger.warn(`Giving up after ${MAX_ATTEMPTS} attempts: ${lastIssue}`);
    throw new AiException('AI_INVALID_RESPONSE');
  }

  private async callWithFallback(
    apiKey: string,
    models: string[],
    userText: string,
    deadline: number,
  ): Promise<{ text: string; model: string }> {
    for (const [index, model] of models.entries()) {
      const remaining = deadline - Date.now();
      if (remaining < MIN_CALL_MS) throw new AiException('AI_TIMEOUT');
      try {
        const text = await this.callGemini(apiKey, model, userText, remaining);
        return { text, model };
      } catch (error) {
        if (!(error instanceof ModelUnavailable)) throw error;
        if (index === models.length - 1) throw error.exception;
        this.logger.warn(
          `Model ${model} unavailable; falling back to ${models[index + 1]}`,
        );
      }
    }
    throw new AiException('AI_UNAVAILABLE');
  }

  /** Simple per-user sliding window so one account cannot drain the API quota. */
  private enforceUserRateLimit(userId: string) {
    const limit = positiveInt(
      process.env.AI_REQUESTS_PER_MINUTE,
      DEFAULT_REQUESTS_PER_MINUTE,
    );
    const now = Date.now();
    const windowStart = now - 60_000;
    const recent = (this.recentRequests.get(userId) ?? []).filter(
      (t) => t > windowStart,
    );
    if (recent.length >= limit) {
      this.recentRequests.set(userId, recent);
      throw new AiException('AI_RATE_LIMITED', {
        retryAfterSeconds: Math.max(
          1,
          Math.ceil((recent[0] + 60_000 - now) / 1000),
        ),
      });
    }
    recent.push(now);
    this.recentRequests.set(userId, recent);

    // Keep the map from growing without bound.
    if (this.recentRequests.size > 5000) {
      for (const [id, times] of this.recentRequests) {
        if (!times.some((t) => t > windowStart)) this.recentRequests.delete(id);
      }
    }
  }

  private async callGemini(
    apiKey: string,
    model: string,
    userText: string,
    remainingMs: number,
  ): Promise<string> {
    const timeoutMs = Math.min(
      remainingMs,
      positiveInt(process.env.GEMINI_TIMEOUT_MS, DEFAULT_TIMEOUT_MS),
    );
    const signal = AbortSignal.timeout(timeoutMs);
    let response: Response;
    try {
      response = await fetch(`${GEMINI_ENDPOINT}/${model}:generateContent`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': apiKey,
        },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: SYSTEM_INSTRUCTION }] },
          contents: [{ role: 'user', parts: [{ text: userText }] }],
          generationConfig: {
            responseMimeType: 'application/json',
            responseSchema: GEMINI_RESPONSE_SCHEMA,
            temperature: 0.4,
            maxOutputTokens: 16_384,
          },
        }),
        redirect: 'error',
        signal,
      });
    } catch (error) {
      // DOMException is not always an `Error` instance, so read the name directly.
      const name = asRecord(error).name;
      if (name === 'TimeoutError' || name === 'AbortError') {
        // A stalled model may be healthy elsewhere, so let the fallback try.
        this.logger.warn(`Model ${model} timed out after ${timeoutMs}ms`);
        throw new ModelUnavailable(new AiException('AI_TIMEOUT'));
      }
      this.logger.error(
        `Gemini request failed: ${typeof name === 'string' ? name : 'unknown error'}`,
      );
      throw new AiException('AI_UNAVAILABLE');
    }

    const body: unknown = await response.json().catch(() => null);
    if (signal.aborted) {
      // The body stalled after the headers arrived.
      throw new ModelUnavailable(new AiException('AI_TIMEOUT'));
    }
    if (!response.ok) throw this.upstreamError(response, body);

    const data = body as GeminiResponse | null;
    if (data?.promptFeedback?.blockReason) {
      throw new AiException('AI_BLOCKED');
    }
    const candidate = data?.candidates?.[0];
    const finish = candidate?.finishReason;
    if (
      finish &&
      [
        'SAFETY',
        'PROHIBITED_CONTENT',
        'BLOCKLIST',
        'SPII',
        'RECITATION',
      ].includes(finish)
    ) {
      throw new AiException('AI_BLOCKED');
    }
    const text = (candidate?.content?.parts ?? [])
      .filter((part) => !part.thought && typeof part.text === 'string')
      .map((part) => part.text)
      .join('');
    if (!text) {
      this.logger.warn(
        `Gemini returned no text (finishReason=${finish ?? 'none'})`,
      );
      throw new AiException('AI_INVALID_RESPONSE');
    }
    if (finish === 'MAX_TOKENS') {
      throw new AiException('AI_INVALID_RESPONSE', {
        message:
          'The requested diagram is too large. Ask for fewer elements and try again.',
      });
    }
    return text;
  }

  private upstreamError(
    response: Response,
    body: unknown,
  ): AiException | ModelUnavailable {
    const { status, message } = asRecord(asRecord(body).error);
    // Google's error message explains schema/model problems. It is logged
    // (truncated) for operators and never returned to the client.
    this.logger.error(
      `Gemini responded ${response.status} ${typeof status === 'string' ? status : ''}: ${
        typeof message === 'string' ? message.slice(0, 300) : ''
      }`,
    );

    if (response.status === 429) {
      const header = Number(response.headers.get('retry-after'));
      return new AiException('AI_RATE_LIMITED', {
        message:
          'The AI service is busy right now. Wait a moment and try again.',
        retryAfterSeconds:
          Number.isFinite(header) && header > 0
            ? header
            : retryDelaySeconds(body),
      });
    }
    if (response.status === 504) return new AiException('AI_TIMEOUT');
    const misconfigured = new AiException('AI_NOT_CONFIGURED', {
      message:
        'The AI assistant is misconfigured on the server. Contact an administrator.',
    });
    // A retired/unknown model or an overloaded one may work with the fallback model.
    if (response.status === 404) return new ModelUnavailable(misconfigured);
    if ([500, 502, 503].includes(response.status)) {
      return new ModelUnavailable(new AiException('AI_UNAVAILABLE'));
    }
    // A bad key, a disabled API or a rejected request are server configuration faults.
    if ([400, 401, 403].includes(response.status)) {
      return new AiException('AI_NOT_CONFIGURED', {
        message:
          'The AI assistant is misconfigured on the server. Contact an administrator.',
      });
    }
    return new AiException('AI_UNAVAILABLE');
  }
}

export function readDiagramType(value: unknown): AiDiagramType | undefined {
  return typeof value === 'string' &&
    (AI_DIAGRAM_TYPES as readonly string[]).includes(value)
    ? (value as AiDiagramType)
    : undefined;
}
