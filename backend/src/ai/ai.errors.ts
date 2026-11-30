import { HttpException, HttpStatus } from '@nestjs/common';

export type AiErrorCode =
  | 'INVALID_PROMPT'
  | 'AI_NOT_CONFIGURED'
  | 'AI_RATE_LIMITED'
  | 'AI_TIMEOUT'
  | 'AI_UNAVAILABLE'
  | 'AI_BLOCKED'
  | 'AI_INVALID_RESPONSE';

const DEFAULTS: Record<
  AiErrorCode,
  { status: HttpStatus; message: string; retryable: boolean }
> = {
  INVALID_PROMPT: {
    status: HttpStatus.BAD_REQUEST,
    message: 'Describe the diagram you want in 3 to 2000 characters.',
    retryable: false,
  },
  AI_NOT_CONFIGURED: {
    status: HttpStatus.SERVICE_UNAVAILABLE,
    message: 'The AI assistant is not configured on the server.',
    retryable: false,
  },
  AI_RATE_LIMITED: {
    status: HttpStatus.TOO_MANY_REQUESTS,
    message: 'Too many AI requests. Wait a moment and try again.',
    retryable: true,
  },
  AI_TIMEOUT: {
    status: HttpStatus.GATEWAY_TIMEOUT,
    message:
      'The AI model took too long to respond. Try again or simplify the prompt.',
    retryable: true,
  },
  AI_UNAVAILABLE: {
    status: HttpStatus.BAD_GATEWAY,
    message: 'The AI service is temporarily unavailable. Try again shortly.',
    retryable: true,
  },
  AI_BLOCKED: {
    status: HttpStatus.UNPROCESSABLE_ENTITY,
    message: 'The AI model declined this prompt. Rephrase it and try again.',
    retryable: false,
  },
  AI_INVALID_RESPONSE: {
    status: HttpStatus.BAD_GATEWAY,
    message:
      'The AI returned a diagram Stargraph could not use. Try again or rephrase the prompt.',
    retryable: true,
  },
};

/**
 * Every AI failure leaves the API as
 * `{ statusCode, error: { code, message, retryable, retryAfterSeconds? } }`.
 * Messages are fixed strings: upstream bodies never reach the client.
 */
export class AiException extends HttpException {
  constructor(
    readonly code: AiErrorCode,
    options: { message?: string; retryAfterSeconds?: number } = {},
  ) {
    const { status, message, retryable } = DEFAULTS[code];
    super(
      {
        statusCode: status,
        error: {
          code,
          message: options.message ?? message,
          retryable,
          ...(options.retryAfterSeconds
            ? { retryAfterSeconds: options.retryAfterSeconds }
            : {}),
        },
      },
      status,
    );
  }
}
