import { type ArgumentsHost, Catch, HttpException, HttpStatus, type OnModuleInit } from '@nestjs/common';
import { RedactedLogger } from './redacted-logger';
import type { Prisma } from '@prisma/client';
import type { Response } from 'express';
import { getRequestId } from './request-context';
import { redact, safeErrorMessage } from './redaction';
import {
  type AppErrorCode,
  buildErrorEnvelope,
  codeForStatus,
} from './error-response';

type RawResponse = string | Record<string, unknown>;

function hasStableCode(value: unknown): value is Record<string, unknown> & { code: string } {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as { code?: unknown }).code === 'string'
  );
}

function normalizeHttpError(exception: HttpException): {
  statusCode: number;
  code: AppErrorCode;
  message: string;
  details?: unknown;
} {
  const statusCode = exception.getStatus();
  const response = exception.getResponse() as RawResponse;

  if (typeof response === 'string') {
    return { statusCode, code: codeForStatus(statusCode), message: response };
  }

  if (hasStableCode(response)) {
    return {
      statusCode,
      code: response.code as AppErrorCode,
      message: typeof response.message === 'string' ? response.message : 'Request failed.',
      details: response.details,
    };
  }

  const message = Array.isArray(response.message)
    ? (response.message as unknown[]).join(', ')
    : typeof response.message === 'string'
      ? response.message
      : 'Request failed.';

  return { statusCode, code: codeForStatus(statusCode), message, details: response.details };
}

function isPrismaError(exception: unknown): exception is Prisma.PrismaClientKnownRequestError {
  return (
    typeof exception === 'object' &&
    exception !== null &&
    (exception as { name?: string }).name === 'PrismaClientKnownRequestError' &&
    (exception as { code?: string }).code === 'P2002'
  );
}

@Catch()
export class AllExceptionsFilter implements OnModuleInit {
  private logger = new RedactedLogger();

  onModuleInit(): void {
    this.logger = new RedactedLogger();
  }

  catch(exception: unknown, host: ArgumentsHost): void {
    const http = host.switchToHttp();
    const response: Response = http.getResponse();
    // Nest may turn a JSON SyntaxError into a BadRequestException with its
    // literal message and no parser type. Keep private panel and image
    // failures content-free, including unexpected database error messages.
    const path = (http.getRequest?.<{ originalUrl?: string }>()?.originalUrl ?? '').split('?', 1)[0];
    const panel = /^\/api\/v1\/bale\/operator(?:\/|$)/iu.test(path);
    const privateImage = /^\/api\/v1\/(?:customers\/me\/support-chat\/images(?:\/|$)|support-chat\/admin\/[^/]+\/images(?:\/|$))/iu.test(path);
    const privateFailure = panel ? 'Panel request failed.' : privateImage ? 'Private image request failed.' : null;
    const requestId = getRequestId();
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('Pragma', 'no-cache');
    if (privateImage) response.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive');

    // body-parser errors are plain Errors, not Nest HttpExceptions. Never log
    // their body or classify a definite transport rejection as an uncertain 500.
    if (typeof exception === 'object' && exception !== null &&
      'type' in exception && exception.type === 'entity.too.large' &&
      'status' in exception && exception.status === HttpStatus.PAYLOAD_TOO_LARGE) {
      response.status(HttpStatus.PAYLOAD_TOO_LARGE).json(buildErrorEnvelope({
        code: 'PAYLOAD_TOO_LARGE', statusCode: HttpStatus.PAYLOAD_TOO_LARGE,
        message: 'The JSON request exceeds the allowed size.', requestId,
      }));
      return;
    }

    // JSON parser diagnostics can contain a literal slice of the incoming
    // request (including Mini App launch credentials). Never log or echo it.
    if (typeof exception === 'object' && exception !== null &&
      'type' in exception && exception.type === 'entity.parse.failed' &&
      'status' in exception && exception.status === HttpStatus.BAD_REQUEST) {
      response.status(HttpStatus.BAD_REQUEST).json(buildErrorEnvelope({
        code: 'INVALID_REQUEST', statusCode: HttpStatus.BAD_REQUEST,
        message: 'Malformed request body.', requestId,
      }));
      return;
    }

    if (exception instanceof HttpException) {
      const { statusCode, code, message, details } = normalizeHttpError(exception);

      const retryAfterSeconds =
        statusCode === HttpStatus.TOO_MANY_REQUESTS
          ? this.rateLimitRetryAfter(exception)
          : undefined;
      if (retryAfterSeconds !== undefined) {
        response.setHeader('Retry-After', String(retryAfterSeconds));
      }

      response.status(statusCode).json(
        buildErrorEnvelope({
          code,
          message: privateFailure ?? safeErrorMessage(message),
          requestId,
          statusCode,
          details: !privateFailure && details !== undefined ? redact(details) : undefined,
        }),
      );
      return;
    }

    if (isPrismaError(exception)) {
      response.status(HttpStatus.CONFLICT).json(
        buildErrorEnvelope({
          code: 'CONFLICT',
          message: 'A record with the same unique value already exists.',
          requestId,
          statusCode: HttpStatus.CONFLICT,
        }),
      );
      return;
    }

    // An unhandled exception is invisible without this: the client only sees a
    // generic 500 envelope, so operators had no way to see that a request failed
    // or why. The message is redacted and the request id is the only identifier
    // that leaves the process.
    this.logger.event('error', {
      event: 'http.unhandled_exception',
      outcome: 'failure',
      errorCode: 'INTERNAL_ERROR',
      data: {
        requestId,
        reason: privateFailure ?? safeErrorMessage(
          exception instanceof Error ? exception.message : String(exception),
        ),
        name: privateFailure ? 'Error' : exception instanceof Error ? exception.name : typeof exception,
      },
    });

    response.status(HttpStatus.INTERNAL_SERVER_ERROR).json(
      buildErrorEnvelope({
        code: 'INTERNAL_ERROR',
        message: 'An unexpected error occurred.',
        requestId,
        statusCode: HttpStatus.INTERNAL_SERVER_ERROR,
      }),
    );
  }

  private rateLimitRetryAfter(exception: HttpException): number | undefined {
    const value = (exception as { retryAfterSeconds?: unknown }).retryAfterSeconds;
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return undefined;
    return Math.max(1, Math.floor(value));
  }
}
