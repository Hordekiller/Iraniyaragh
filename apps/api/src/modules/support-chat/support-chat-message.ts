import { BadRequestException } from '@nestjs/common';

export function parseSupportChatMessage(body: unknown): { clientKey: string; content: string } {
  if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).length !== 2 ||
      !Object.hasOwn(body, 'clientKey') || !Object.hasOwn(body, 'content')) {
    throw new BadRequestException('Only a message and its idempotency key are accepted.');
  }
  const { clientKey, content } = body as Record<string, unknown>;
  if (typeof clientKey !== 'string' || !/^[a-zA-Z0-9_-]{16,80}$/.test(clientKey) ||
      typeof content !== 'string' || !content.trim() || content.length > 2000 || content.includes('\0')) {
    throw new BadRequestException('Invalid support message or idempotency key.');
  }
  return { clientKey, content: content.trim() };
}
