import { randomBytes } from 'node:crypto';
import {
  createParamDecorator, ForbiddenException, Inject, Injectable, NotFoundException,
  ServiceUnavailableException, UnauthorizedException, type CanActivate, type ExecutionContext,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { getRequestId } from '../../common/request-context';
import { AuditLogService } from '../audit/audit-log.service';
import { RateLimitException } from '../auth/rate-limit.service';
import { REDIS_CLIENT, type RedisClient } from '../redis/redis.client';
import {
  pseudonym, readPanelConfig, verifyBaleLaunch,
  type OperatorPairs, type OperatorSlot, type PanelConfig,
} from './bale-operator-init';

export type BaleOperatorPrincipal = Readonly<{
  slot: OperatorSlot; sessionKey: string; operatorKey: string; operatorKeys: readonly [string, string]; pairs: OperatorPairs; notBefore: Date; panelRevision: string;
}>;

const principal = Symbol('bale-panel-principal');
type PanelRequest = Request & { [principal]?: BaleOperatorPrincipal };
export const BaleOperator = createParamDecorator((_: unknown, context: ExecutionContext) => {
  const who = context.switchToHttp().getRequest<PanelRequest>()[principal];
  if (!who) throw new UnauthorizedException();
  return who;
});

const prefix = 'iy:{bale-panel}:v1:';
const sessionSeconds = 300;

// The one-shot launch proof and slot rotation must be atomic across replicas.
// Replay TTL covers the complete inclusive [-15,+120] second acceptance window.
const claim = [
  "if not redis.call('SET', KEYS[1], '1', 'NX', 'EX', 150) then return 0 end",
  "redis.call('SET', KEYS[2], ARGV[1], 'EX', ARGV[2])",
  'return 1',
].join('\n');

const budget = [
  "local count = redis.call('INCR', KEYS[1])",
  "if count == 1 then redis.call('EXPIRE', KEYS[1], 60) end",
  'return count',
].join('\n');

const checkSession = [
  'for slot = 1, 2 do',
  "  if redis.call('GET', KEYS[slot]) == ARGV[1] then",
  "    if ARGV[2] == 'logout' then redis.call('DEL', KEYS[slot])",
  '    else',
  "      local count = redis.call('INCR', KEYS[slot+2])",
  "      if count == 1 then redis.call('EXPIRE', KEYS[slot+2], 60) end",
  '      if count > 90 then return -1 end',
  '    end',
  '    return slot',
  '  end',
  'end',
  'return 0',
].join('\n');

function checkRequest(req: Request, res: Response) {
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive');
  const canonical = 'https://iraniyaragh.com';
  if (process.env.PUBLIC_WEB_ORIGIN !== canonical) throw new NotFoundException();
  const origin = req.headers.origin;
  const site = req.headers['sec-fetch-site'];
  if ((req.method !== 'GET' || origin !== undefined) && origin !== canonical) throw new ForbiddenException();
  if (site !== undefined && site !== 'same-origin') throw new ForbiddenException();
  const path = req.originalUrl.split('?', 1)[0];
  if (!/^\/api\/v1\/bale\/operator(?:\/[a-zA-Z0-9_-]+)+$/u.test(path) ||
      !['GET', 'POST', 'DELETE'].includes(req.method)) throw new NotFoundException();
  if (req.method !== 'GET' && req.originalUrl.includes('?')) throw new ForbiddenException();
  if (req.method === 'POST' && !req.is('application/json')) throw new ForbiddenException();
  const userAgent = req.headers['user-agent'];
  if (!userAgent || userAgent.length > 1024) throw new UnauthorizedException();
  return userAgent;
}

async function currentConfig() {
  const config = await readPanelConfig().catch(() => null);
  if (!config) throw new NotFoundException();
  return config;
}

function binding(config: PanelConfig, token: string, agent: string) {
  return pseudonym(config.key, 'session', JSON.stringify([config.revision, token, agent]));
}

@Injectable()
export class BaleOperatorGuard implements CanActivate {
  constructor(
    @Inject(REDIS_CLIENT) private readonly redis: RedisClient,
    @Inject(AuditLogService) private readonly audit: AuditLogService,
  ) {}

  private async evaluate(script: string, keys: string[], ...args: string[]) {
    try {
      const result = await this.redis.eval(script, keys.length, ...keys, ...args);
      if (typeof result === 'number' && Number.isSafeInteger(result)) return result;
    } catch { /* Do not forward connection, key or payload details. */ }
    throw new ServiceUnavailableException();
  }

  async record(slot: OperatorSlot, action: 'login' | 'logout' | 'order-detail') {
    try {
      await this.audit.record({ action: 'bale.panel.' + action, entityType: 'BalePanel',
        metadata: { slot }, requestId: getRequestId() });
    } catch { throw new ServiceUnavailableException(); }
  }

  async launch(req: Request, res: Response, body: unknown) {
    const agent = checkRequest(req, res);
    if (req.originalUrl !== '/api/v1/bale/operator/session' || req.headers.authorization) throw new ForbiddenException();
    const config = await currentConfig();
    const ip = req.ip ?? req.socket.remoteAddress;
    if (!ip) throw new UnauthorizedException();
    const count = await this.evaluate(budget, [prefix + 'launch:' + pseudonym(config.key, 'ip', ip)]);
    if (count > 12) throw new RateLimitException(60);
    const launch = verifyBaleLaunch(body, config);
    if (!launch) throw new UnauthorizedException();
    const token = randomBytes(32).toString('base64url');
    const expiresAt = new Date(Date.now() + sessionSeconds * 1000).toISOString();
    const accepted = await this.evaluate(claim,
      [prefix + 'proof:' + launch.replay, prefix + 'slot:' + launch.slot],
      binding(config, token, agent), String(sessionSeconds));
    if (accepted !== 1) throw new UnauthorizedException();
    await this.record(launch.slot, 'login');
    return { data: { slot: launch.slot, token, expiresAt } };
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const http = context.switchToHttp();
    const req = http.getRequest<PanelRequest>();
    const agent = checkRequest(req, http.getResponse<Response>());
    const token = /^Bearer ([A-Za-z0-9_-]{43})$/u.exec(req.headers.authorization ?? '')?.[1];
    if (!token) throw new UnauthorizedException();
    const config = await currentConfig();
    const sessionKey = binding(config, token, agent);
    const logout = req.method === 'DELETE' && req.originalUrl === '/api/v1/bale/operator/session';
    if (req.method === 'DELETE' && !logout) throw new NotFoundException();
    const slot = await this.evaluate(checkSession,
      ['slot:1', 'slot:2', 'budget:1', 'budget:2'].map(key => prefix + key),
      sessionKey, logout ? 'logout' : 'check');
    if (slot === -1) throw new RateLimitException(60);
    if (slot !== 1 && slot !== 2) throw new UnauthorizedException();
    if (logout) await this.record(slot, 'logout');
    const operatorKeys = config.pairs.map(pair => pseudonym(config.key, 'operator', pair.senderId));
    const operatorKey = operatorKeys[slot - 1];
    Object.defineProperty(req, principal, { value: Object.freeze({
      slot, operatorKey, operatorKeys, sessionKey, pairs: config.pairs, notBefore: config.notBefore, panelRevision: config.revision,
    }) });
    return true;
  }
}
