import { randomUUID } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { supportImagesEnabled } from './support-chat-images';
import { Body, ConflictException, Controller, Get, Header, NotFoundException, Param, Post } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service';
import { CurrentPrincipal, RequireAuthentication, RequireLiveSession, RequirePermission } from '../auth/auth.guard';
import type { AuthPrincipalContext } from '../auth/auth-principal.service';
import { parseSupportChatMessage } from './support-chat-message';

export function requireSupportOperator(principal: AuthPrincipalContext) {
  const twoConfigured = process.env.SUPPORT_CHAT_STAFF_OPERATOR_USER_IDS;
  const ids = twoConfigured === undefined
    ? [process.env.SUPPORT_CHAT_STAFF_OPERATOR_USER_ID ?? '']
    : twoConfigured.split(',').map(id => id.trim());
  const expectedSize = twoConfigured === undefined ? 1 : 2;
  if (process.env.SUPPORT_CHAT_ENABLED !== 'true' || ids.length !== expectedSize ||
      new Set(ids).size !== expectedSize || ids.some(id => !/^[a-zA-Z0-9_-]{1,128}$/.test(id)) ||
      !ids.includes(principal.userId)) throw new NotFoundException();
}

type Reply = { id: string; createdAt: Date; content: string; sender: 'OPERATOR' };

@Controller({ path: 'support-chat/admin', version: '1' })
@RequireAuthentication('STAFF_MFA')
@RequireLiveSession()
export class SupportChatStaffController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  @Header('Cache-Control', 'private, no-store')
  @RequirePermission('customers.read')
  async queue(@CurrentPrincipal() principal: AuthPrincipalContext) {
    requireSupportOperator(principal);
    const threads = await this.prisma.$queryRaw<{ id: string; latestAt: Date }[]>`
      SELECT c."id", MAX(m."createdAt") AS "latestAt"
      FROM "SupportConversation" AS c JOIN "SupportChatMessage" AS m ON m."conversationId" = c."id"
      GROUP BY c."id" ORDER BY "latestAt" DESC, c."id" DESC LIMIT 50`;
    return { data: { threads } };
  }

  @Get('delivery-audit')
  @Header('Cache-Control', 'private, no-store')
  @RequirePermission('customers.read')
  async deliveryAudit(@CurrentPrincipal() principal: AuthPrincipalContext) {
    requireSupportOperator(principal);
    const entries = await this.prisma.$queryRaw`
      SELECT "botId", "eventId", "noticeId", "attempts", "firstSeenAt", "lastSeenAt", "resolvedAt", "quarantinedAt"
      FROM "SupportChatBaleDeferred" ORDER BY "lastSeenAt" DESC LIMIT 50`;
    return { data: { entries } };
  }

  @Get(':threadId')
  @Header('Cache-Control', 'private, no-store')
  @RequirePermission('customers.read')
  async messages(@CurrentPrincipal() principal: AuthPrincipalContext, @Param('threadId') threadId: string) {
    requireSupportOperator(principal);
    const messages = await this.prisma.$queryRaw`
      SELECT recent."id", recent."content", recent."sender", recent."createdAt"
      ${supportImagesEnabled() ? Prisma.sql`, EXISTS (SELECT 1 FROM "SupportChatImage" i WHERE i."messageId" = recent."id") AS "hasImage"` : Prisma.empty}
      FROM (
        SELECT "id", "content", "sender", "createdAt" FROM "SupportChatMessage"
        WHERE "conversationId" = ${threadId}
        ORDER BY "createdAt" DESC, "id" DESC LIMIT 50
      ) AS recent ORDER BY "createdAt" ASC, "id" ASC`;
    const [snapshot] = process.env.SUPPORT_CHAT_CONTACT_REQUIRED === 'true'
      ? await this.prisma.$queryRaw<{ name: string | null; mobile: string | null }[]>`
        SELECT "contactName" AS name, "contactMobile" AS mobile FROM "SupportConversation" WHERE "id" = ${threadId}`
      : [];
    const contact = snapshot?.name && snapshot.mobile ? { name: snapshot.name, mobile: snapshot.mobile } : undefined;
    return { data: { messages, ...(contact ? { contact } : {}) } };
  }

  @Post(':threadId/replies')
  @Header('Cache-Control', 'private, no-store')
  @RequirePermission('customers.manage')
  async reply(@CurrentPrincipal() principal: AuthPrincipalContext, @Param('threadId') threadId: string, @Body() body: unknown) {
    requireSupportOperator(principal);
    const { clientKey, content } = parseSupportChatMessage(body);
    // Customer keys disallow punctuation. Prefixes reserve separate namespaces.
    const key = 'operator:' + clientKey;
    const message = await this.prisma.$transaction(async tx => {
      const [thread] = await tx.$queryRaw<{ id: string }[]>`
        SELECT "id" FROM "SupportConversation" WHERE "id" = ${threadId} FOR UPDATE`;
      if (!thread) throw new NotFoundException();
      const [existing] = await tx.$queryRaw<Reply[]>`
        SELECT "id", "content", "sender", "createdAt" FROM "SupportChatMessage"
        WHERE "conversationId" = ${thread.id} AND "clientKey" = ${key}`;
      if (existing) {
        if (existing.content !== content) throw new ConflictException('This key already belongs to a different reply.');
        return existing;
      }
      const [created] = await tx.$queryRaw<Reply[]>`
        INSERT INTO "SupportChatMessage" ("id", "conversationId", "clientKey", "content", "sender")
        VALUES (${randomUUID()}, ${thread.id}, ${key}, ${content}, 'OPERATOR')
        RETURNING "id", "content", "sender", "createdAt"`;
      return created;
    });
    return { data: { message } };
  }
}
