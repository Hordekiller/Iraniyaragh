import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { constants } from 'node:fs';
import { open } from 'node:fs/promises';
import { isAbsolute } from 'node:path';

type Pair = Readonly<{ senderId: string; chatId: string }>;
export type OperatorPairs = readonly [Pair, Pair];
export type OperatorSlot = 1 | 2;
export type PanelConfig = Readonly<{
  key: Buffer; revision: string; pairs: OperatorPairs; notBefore: Date;
}>;

export const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');
const hmac = (key: Buffer, value: string) => createHmac('sha256', key).update(value).digest();
export const pseudonym = (key: Buffer, scope: string, value: string) =>
  hmac(key, 'iy-panel:v1:' + scope + ':' + value).toString('hex');

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function validId(value: unknown): value is string {
  return typeof value === 'string' && /^[1-9][0-9]{0,15}$/u.test(value) && Number.isSafeInteger(Number(value));
}

function parsePair(value: unknown): Pair | null {
  if (!record(value) || Object.keys(value).length !== 2 || !validId(value.senderId) || !validId(value.chatId)) return null;
  return { senderId: value.senderId, chatId: value.chatId };
}

// A separate verification secret, never the worker's bot API credential.
export function parsePanelConfig(input: unknown, cutover: string, now: number): PanelConfig | null {
  if (!record(input) || Object.keys(input).length !== 3 || input.botUsername !== 'Iraniyaragh_bot' ||
      typeof input.verificationKeyHex !== 'string' || !/^[0-9a-f]{64}$/u.test(input.verificationKeyHex) ||
      !Array.isArray(input.operators) || input.operators.length !== 2) return null;
  const first = parsePair(input.operators[0]);
  const second = parsePair(input.operators[1]);
  if (!first || !second || first.senderId === second.senderId || first.chatId === second.chatId) return null;
  const timestamp = Date.parse(cutover);
  if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/u.test(cutover) ||
      !Number.isFinite(timestamp) || timestamp > now || new Date(timestamp).toISOString() !== cutover) return null;
  const key = Buffer.from(input.verificationKeyHex, 'hex');
  if (new Set(key).size < 8) return null;
  const pairs: OperatorPairs = [first, second];
  return { key, pairs, revision: pseudonym(key, 'revision', JSON.stringify([pairs, cutover])), notBefore: new Date(timestamp) };
}

export async function readPanelConfig(env = process.env): Promise<PanelConfig | null> {
  const path = env.SUPPORT_CHAT_BALE_PANEL_SECRET_FILE;
  if (env.NODE_ENV !== 'production' || env.SUPPORT_CHAT_BALE_OWNER_TEST_ENABLED === 'true' || env.SUPPORT_CHAT_ENABLED !== 'true' ||
      env.SUPPORT_CHAT_CONTACT_REQUIRED !== 'true' || env.SUPPORT_CHAT_BALE_OPERATOR_COORDINATION !== 'true' ||
      env.SUPPORT_CHAT_BALE_PANEL_ENABLED !== 'true' || !path || !isAbsolute(path) ||
      path === env.SUPPORT_CHAT_PROD_SECRET_FILE) return null;
  const file = await open(path, constants.O_RDONLY | constants.O_NONBLOCK | constants.O_NOFOLLOW);
  try {
    const stat = await file.stat();
    if (!stat.isFile() || stat.uid !== process.getuid?.() || (stat.mode & 0o777) !== 0o600 ||
        stat.size < 1 || stat.size > 4096) return null;
    const buffer = Buffer.alloc(4097);
    const { bytesRead } = await file.read(buffer, 0, buffer.length, 0);
    if (bytesRead !== stat.size) return null;
    return parsePanelConfig(JSON.parse(buffer.subarray(0, bytesRead).toString('utf8')),
      env.SUPPORT_CHAT_BALE_PANEL_CUTOVER ?? '', Date.now());
  } catch { return null; } finally { await file.close(); }
}

// https://docs.bale.ai/miniapp#webappinitdata — authenticate the original,
// once-decoded string values, never reserialized JSON or initDataUnsafe.
function launchFields(raw: string) {
  const fields = new Map<string, string>();
  const decode = (part: string) => decodeURIComponent(part.replaceAll('+', ' '));
  for (const field of raw.split('&')) {
    const split = field.indexOf('=');
    if (split < 1 || fields.size >= 24) return null;
    const key = decode(field.slice(0, split));
    const value = decode(field.slice(split + 1));
    if (!/^[a-zA-Z0-9_]{1,64}$/u.test(key) || fields.has(key) || /[\p{Cc}]/u.test(value)) return null;
    fields.set(key, value);
  }
  return fields;
}

// The signed field names are ASCII. Preserve code-unit order independently
// of the server locale; a language-aware collation can change signature bytes.
function compareLaunchKeys(left: string, right: string): number {
  if (left === right) return 0;
  return left < right ? -1 : 1;
}

export function verifyBaleLaunch(body: unknown, config: PanelConfig, now = Date.now()) {
  try {
    if (!record(body) || Object.keys(body).length !== 1 || typeof body.initData !== 'string' ||
        Buffer.byteLength(body.initData, 'utf8') > 8192) return null;
    const fields = launchFields(body.initData);
    const hash = fields?.get('hash');
    if (!fields || !hash || !/^[0-9a-fA-F]{64}$/u.test(hash)) return null;
    fields.delete('hash');
    const check = [...fields.keys()].sort(compareLaunchKeys).map(key => key + '=' + fields.get(key)).join('\n');
    if (!timingSafeEqual(hmac(config.key, check), Buffer.from(hash, 'hex'))) return null;
    const stamp = fields.get('auth_date') ?? '';
    const query = fields.get('query_id');
    if (!/^[1-9]\d{9}$/u.test(stamp) || !query?.trim() || query.length > 512 ||
        (fields.has('chat_type') && fields.get('chat_type') !== 'sender')) return null;
    const age = Math.floor(now / 1000) - Number(stamp);
    if (age < -15 || age > 120 || Number(stamp) * 1000 < config.notBefore.getTime()) return null;
    const user: unknown = JSON.parse(fields.get('user') ?? '');
    if (!record(user) || !Number.isSafeInteger(user.id) || typeof user.first_name !== 'string' || user.is_bot === true) return null;
    const index = config.pairs.findIndex(pair => pair.senderId === String(user.id));
    if (index < 0) return null;
    return { slot: (index + 1) as OperatorSlot, replay: sha256(query) };
  } catch {
    // Includes URI and JSON parser failures. Never propagate their messages.
    return null;
  }
}
