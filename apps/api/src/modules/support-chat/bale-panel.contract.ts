import { createHash, createHmac } from 'node:crypto';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import type { BaleOperatorPrincipal } from './bale-operator.guard';
import { isSupportReference } from './support-chat-bale-text';
import { parseSupportChatMessage } from './support-chat-message';

export type PanelHead = {
  generation: string;
  contactMarker: string;
  customerId: string;
  latestId: string;
  latestAt: Date;
  firstReplyId: string | null;
  messageCount: bigint;
  name: string | null;
  mobile: string | null;
};

export function requireThreadId(id: string) {
  if (typeof id !== 'string' || !isSupportReference(id)) throw new NotFoundException();
}

export function operatorSlot(key: string | null, op: BaleOperatorPrincipal): 1 | 2 | null {
  for (const slot of [1, 2] as const) {
    const pair = op.pairs[slot - 1];
    if (key?.startsWith(`bale:${pair.senderId}:${pair.chatId}:`) ||
        key?.startsWith(`operator:panel:v1:${slot}:${op.operatorKeys[slot - 1]}:`)) return slot;
  }
  return null; // staff, customer or an unknown historical operator
}

export function publicGeneration(op: BaleOperatorPrincipal, id: string, contactMarker: string) {
  // Stable across ordering ties. The server-only contact marker never goes on the wire.
  const value = createHmac('sha256', op.panelRevision)
    .update(JSON.stringify(['bale-web-generation-v1', id, contactMarker])).digest('hex');
  return [value.slice(0, 8), value.slice(8, 12), '4' + value.slice(13, 16),
    '8' + value.slice(17, 20), value.slice(20, 32)].join('-');
}

export function revision(id: string, head: PanelHead): string {
  // Include the direct worker's first-reply winner even for tied or out-of-order timestamps.
  return createHash('sha256')
    .update([id, head.generation, head.customerId, head.latestId, head.firstReplyId, head.messageCount].join(':')).digest('hex');
}

export function pageCursor(scope: string, date: Date, id: string): string {
  return Buffer.from(`${scope}|${date.toISOString()}|${id}`).toString('base64url');
}

export function parseCursor(value: unknown, scope: string) {
  if (value === undefined) return null;
  if (typeof value !== 'string' || !/^[\w-]{1,160}$/.test(value)) throw new BadRequestException();
  const [owner, stamp, id] = Buffer.from(value, 'base64url').toString().split('|');
  const date = new Date(stamp);
  if (owner !== scope || !isSupportReference(id) || !Number.isFinite(date.getTime()) || pageCursor(scope, date, id) !== value) {
    throw new BadRequestException();
  }
  return { stamp, id };
}

export function historyCursor(threadId: string, generation: string, date: Date, id: string) {
  return pageCursor(threadId + ':' + generation, date, id);
}

export function parseHistoryCursor(value: unknown, threadId: string) {
  if (value === undefined) return null;
  if (typeof value !== 'string' || !/^[\w-]{1,256}$/u.test(value)) throw new BadRequestException();
  const [scope, stamp, id] = Buffer.from(value, 'base64url').toString('utf8').split('|');
  const [owner, generation] = scope.split(':');
  const date = new Date(stamp);
  if (owner !== threadId || !isSupportReference(generation) || !isSupportReference(id) ||
      !Number.isFinite(date.getTime()) || historyCursor(threadId, generation, date, id) !== value) {
    throw new BadRequestException();
  }
  return { stamp, id, generation };
}

function fields(body: unknown, names: string[]) {
  if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).length !== names.length ||
    !names.every(name => Object.hasOwn(body, name))) throw new BadRequestException();
  return body as Record<string, unknown>;
}

export function parsePresence(body: unknown) {
  const { typing, expectedGeneration } = fields(body, ['typing', 'expectedGeneration']);
  if (typeof typing !== 'boolean' || typeof expectedGeneration !== 'string' || !isSupportReference(expectedGeneration)) throw new BadRequestException();
  return { typing, expectedGeneration };
}

export function parseReply(body: unknown) {
  const { clientMessageId, text, expectedRevision, expectedGeneration } =
    fields(body, ['clientMessageId', 'text', 'expectedRevision', 'expectedGeneration']);
  if (typeof clientMessageId !== 'string' || !isSupportReference(clientMessageId) ||
      typeof expectedGeneration !== 'string' || !isSupportReference(expectedGeneration) ||
      typeof expectedRevision !== 'string' || !/^[a-f0-9]{64}$/.test(expectedRevision)) throw new BadRequestException();
  const { content } = parseSupportChatMessage({ clientKey: clientMessageId, content: text });
  return { clientMessageId, expectedRevision, expectedGeneration, content };
}
