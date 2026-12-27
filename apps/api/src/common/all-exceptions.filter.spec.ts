import { BadRequestException, HttpStatus, ServiceUnavailableException } from '@nestjs/common';
import type { ArgumentsHost } from '@nestjs/common';
import type { Response } from 'express';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { RateLimitException } from '../modules/auth/rate-limit.service';
import type { ErrorEnvelope } from './error-response';
import { AllExceptionsFilter } from './all-exceptions.filter';
import { runWithRequestContext } from './request-context';

const requestId = 'req-filter-1';

function createFilter() {
  const replied: Array<{ status: number; body: unknown }> = [];
  const headers: Record<string, string> = {};
  const response = {
    statusCode: 200,
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    setHeader(name: string, value: string | number | string[]) {
      headers[name.toLowerCase()] = String(value);
      return this;
    },
    json(body: unknown) {
      replied.push({ status: this.statusCode, body });
      return this;
    },
  } as unknown as Response;

  return { filter: new AllExceptionsFilter(), response, replied, headers };
}

describe('AllExceptionsFilter', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('never sends JSON parser body fragments to logs or responses', () => {
    const { filter, response, replied } = createFilter();
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const exception = Object.assign(new SyntaxError('sensitive launch fragment'), {
      type: 'entity.parse.failed', status: 400,
    });
    filter.catch(exception, { switchToHttp: () => ({ getResponse: () => response }) } as unknown as ArgumentsHost);
    expect(replied).toMatchObject([{ status: 400, body: { code: 'INVALID_REQUEST', message: 'Malformed request body.' } }]);
    expect(JSON.stringify(replied)).not.toContain('sensitive launch fragment');
    expect(log).not.toHaveBeenCalled();
  });

  it.each(['/api/v1/customers/me/support-chat/images', '/api/v1/customers/me/support-chat/images/opaque',
    '/api/v1/support-chat/admin/thread/images/opaque?example=1'])('never exposes private image errors on %s', originalUrl => {
    const { filter, response, replied, headers } = createFilter();
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const host = { switchToHttp: () => ({ getResponse: () => response, getRequest: () => ({ originalUrl }) }) } as unknown as ArgumentsHost;
    const secret = 'synthetic-image-body-not-a-real-photo';
    filter.catch(new BadRequestException({ code: 'INVALID_REQUEST', message: secret, details: { imageBase64: secret } }), host);
    expect(replied[0]).toMatchObject({ status: 400, body: { message: 'Private image request failed.' } });
    expect(headers['cache-control']).toBe('no-store');
    expect(headers['x-robots-tag']).toContain('noindex');
    filter.catch(new Error(secret), host);
    expect(replied[1]).toMatchObject({ status: 500, body: { code: 'INTERNAL_ERROR' } });
    expect(JSON.stringify(replied)).not.toContain(secret);
    expect(JSON.stringify(log.mock.calls)).not.toContain(secret);
  });

  it('wraps a standard HttpException in the error envelope with a request id', () => {
    createContext(() => {
      const { filter, response, replied } = createFilter();
      const error = new BadRequestException('bad input');
      filter.catch(error, { switchToHttp: () => ({ getResponse: () => response }) } as unknown as ArgumentsHost);
      expect(replied).toHaveLength(1);
      const { status, body } = replied[0];
      expect(status).toBe(HttpStatus.BAD_REQUEST);
      expect(body).toMatchObject({
        code: 'INVALID_REQUEST',
        statusCode: 400,
        requestId: 'req-filter-1',
      });
    });
  });

  it('maps a ValidationPipe rejection (array message) to the stable 400 INVALID_REQUEST envelope', () => {
    createContext(() => {
      const { filter, response, replied } = createFilter();
      const error = new BadRequestException(['secret must be longer than or equal to 16 characters', 'secret should not contain spaces']);
      filter.catch(error, { switchToHttp: () => ({ getResponse: () => response }) } as unknown as ArgumentsHost);
      const last = replied[replied.length - 1] as { status: number; body: ErrorEnvelope };
      expect(last.status).toBe(400);
      expect(last.body).toMatchObject({
        code: 'INVALID_REQUEST',
        statusCode: 400,
        message: 'secret must be longer than or equal to 16 characters, secret should not contain spaces',
      });
    });
  });

  it('preserves a stable code and redacts secret-like details when the exception carries them', () => {
    createContext(() => {
      const { filter, response, replied } = createFilter();
      const error = new BadRequestException({
        code: 'VALIDATION_ERROR',
        message: 'Validation failed',
        details: { password: ['must be at least 8 characters'], email: 'already-taken' },
      });
      filter.catch(error, { switchToHttp: () => ({ getResponse: () => response }) } as unknown as ArgumentsHost);
      const { body } = replied[0] as { body: ErrorEnvelope };
      expect(body.code).toBe('VALIDATION_ERROR');
      expect(body.details).toEqual({ password: '[REDACTED]', email: 'already-taken' });
    });
  });

  it('routes health not-ready 503 through a stable HEALTH_NOT_READY code', () => {
    createContext(() => {
      const { filter, response, replied } = createFilter();
      const error = new ServiceUnavailableException({
        code: 'HEALTH_NOT_READY',
        message: 'Required dependency is unavailable',
        details: { status: 'not_ready' },
      });
      filter.catch(error, { switchToHttp: () => ({ getResponse: () => response }) } as unknown as ArgumentsHost);
      const { status, body } = replied[0] as { status: number; body: ErrorEnvelope };
      expect(status).toBe(503);
      expect(body.code).toBe('HEALTH_NOT_READY');
      expect(body.details).toEqual({ status: 'not_ready' });
    });
  });

  it('maps Prisma duplicate-key errors to a 409 CONFLICT envelope', () => {
    createContext(() => {
      const { filter, response, replied } = createFilter();
      const prismaError = { name: 'PrismaClientKnownRequestError', code: 'P2002' };
      filter.catch(prismaError, { switchToHttp: () => ({ getResponse: () => response }) } as unknown as ArgumentsHost);
      const { status, body } = replied[0] as { status: number; body: ErrorEnvelope };
      expect(status).toBe(409);
      expect(body.code).toBe('CONFLICT');
    });
  });

  it('redacts secret-like details before replying', () => {
    createContext(() => {
      const { filter, response, replied } = createFilter();
      const error = new BadRequestException({
        code: 'INVALID_REQUEST',
        message: 'boom',
        details: { token: 'secret-token-value-abcdefghijklmnop' },
      });
      filter.catch(error, { switchToHttp: () => ({ getResponse: () => response }) } as unknown as ArgumentsHost);
      const body = replied[0].body as { details: Record<string, unknown> };
      expect(body.details.token).toBe('[REDACTED]');
    });
  });

  it('masks unknown errors as a generic 500 envelope', () => {
    createContext(() => {
      const { filter, response, replied } = createFilter();
      filter.catch(new Error('database password=topsecret connection refused'), {
        switchToHttp: () => ({ getResponse: () => response }),
      } as unknown as ArgumentsHost);
      const { status, body } = replied[0] as { status: number; body: ErrorEnvelope };
      expect(status).toBe(500);
      expect(body.code).toBe('INTERNAL_ERROR');
      expect(JSON.stringify(body)).not.toContain('topsecret');
    });
  });

  it('emits a bounded Retry-After header on 429 rate-limit responses', () => {
    createContext(() => {
      const { filter, response, headers } = createFilter();
      const error = new RateLimitException(45.7);
      filter.catch(error, { switchToHttp: () => ({ getResponse: () => response }) } as unknown as ArgumentsHost);
      expect(headers['retry-after']).toBe('45');
    });
  });

  function createContext(runBody: () => void): void {
    runWithRequestContext(
      { requestId, correlationId: requestId, startedAt: 'x' },
      () => runBody(),
    );
  }
});
