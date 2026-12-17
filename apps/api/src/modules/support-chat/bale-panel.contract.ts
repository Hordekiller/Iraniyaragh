import { createHash } from 'node:crypto';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import type { BaleOperatorPrincipal } from './bale-operator.guard';
import { isSupportReference } from './support-chat-bale-text';
import { parseSupportChatMessage } from './support-chat-message';

export type PanelHead = {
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

export function revision(id: string, head: PanelHead): string {
  // Include the direct worker's first-reply winner even for tied or out-of-order timestamps.
  return createHash('sha256')
    .update([id, head.customerId, head.latestId, head.firstReplyId, head.messageCount].join(':')).digest('hex');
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

function fields(body: unknown, names: string[]) {
  if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).length !== names.length ||
    !names.every(name => Object.hasOwn(body, name))) throw new BadRequestException();
  return body as Record<string, unknown>;
}

export function parsePresence(body: unknown) {
  const { typing } = fields(body, ['typing']);
  if (typeof typing !== 'boolean') throw new BadRequestException();
  return typing;
}

export function parseReply(body: unknown) {
  const { clientMessageId, text, expectedRevision } = fields(body, ['clientMessageId', 'text', 'expectedRevision']);
  if (typeof clientMessageId !== 'string' || !isSupportReference(clientMessageId) ||
      typeof expectedRevision !== 'string' || !/^[a-f0-9]{64}$/.test(expectedRevision)) throw new BadRequestException();
  const { content } = parseSupportChatMessage({ clientKey: clientMessageId, content: text });
  return { clientMessageId, expectedRevision, content };
}
