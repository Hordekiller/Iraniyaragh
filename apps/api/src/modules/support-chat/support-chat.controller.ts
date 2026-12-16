import { randomUUID } from 'node:crypto';
import { BadRequestException, Body, ConflictException, Controller, Get, Header, HttpException, Module, NotFoundException, Post } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service';
import { CurrentPrincipal, RequireAuthentication, RequireLiveSession } from '../auth/auth.guard';
import type { AuthPrincipalContext } from '../auth/auth-principal.service';
import { parseSupportChatMessage } from './support-chat-message';
import { BALE_TEXT_CONSENT } from './support-chat-bale-text';
import { SupportChatStaffController } from './support-chat-staff.controller';
import { SupportChatAvailabilityController } from './support-chat-availability.controller';

type Message = { id: string; createdAt: Date; content: string; sender: 'CUSTOMER' | 'OPERATOR' };

function requireFeature() {
  if (process.env.SUPPORT_CHAT_ENABLED !== 'true') throw new NotFoundException();
}

@Controller({ path: 'customers/me/support-chat', version: '1' })
@RequireAuthentication('CUSTOMER_OTP')
@RequireLiveSession()
export class SupportChatController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  @Header('Cache-Control', 'private, no-store')
  async messages(@CurrentPrincipal() principal: AuthPrincipalContext) {
    requireFeature();
    const rows = await this.prisma.$queryRaw<Message[]>`
      SELECT m."id", m."content", m."sender", m."createdAt"
      FROM "SupportChatMessage" AS m
      JOIN "SupportConversation" AS c ON c."id" = m."conversationId"
      WHERE c."ownerId" = ${principal.userId}
      ORDER BY m."createdAt" DESC, m."id" DESC LIMIT 50`;
    return { data: { messages: rows.reverse() } };
  }

  @Post()
  @Header('Cache-Control', 'private, no-store')
  async append(@CurrentPrincipal() principal: AuthPrincipalContext, @Body() body: unknown) {
    requireFeature();
    const payload = body as Record<string, unknown> | null;
    const wantsBale = payload && Object.hasOwn(payload, 'baleTextConsent');
    const copy = wantsBale ? Object.fromEntries(Object.entries(payload).filter(([key]) => key !== 'baleTextConsent')) : body;
    const { clientKey, content } = parseSupportChatMessage(copy);
    if (wantsBale && payload.baleTextConsent !== BALE_TEXT_CONSENT) throw new BadRequestException('Unknown consent notice version.');
    const consent = wantsBale && process.env.SUPPORT_CHAT_BALE_TEXT_ENABLED === 'true' ? BALE_TEXT_CONSENT : null;
    const message = await this.prisma.$transaction(async tx => {
      await tx.$executeRaw`INSERT INTO "SupportConversation" ("id", "ownerId")
        VALUES (${randomUUID()}, ${principal.userId}) ON CONFLICT ("ownerId") DO NOTHING`;
      const [thread] = await tx.$queryRaw<{ id: string }[]>`
        SELECT "id" FROM "SupportConversation" WHERE "ownerId" = ${principal.userId} FOR UPDATE`;
      const [existing] = await tx.$queryRaw<(Message & { baleTextConsent: string | null })[]>`
        SELECT "id", "content", "sender", "createdAt", "baleTextConsent" FROM "SupportChatMessage"
        WHERE "conversationId" = ${thread.id} AND "clientKey" = ${clientKey}`;
      if (existing) {
        if (existing.content !== content || (consent && existing.baleTextConsent !== consent)) throw new ConflictException('This key already belongs to a different message.');
        return { id: existing.id, content: existing.content, sender: existing.sender, createdAt: existing.createdAt };
      }
      const [counts] = await tx.$queryRaw<{ count: bigint }[]>`
        SELECT count(*) AS count FROM "SupportChatMessage"
        WHERE "conversationId" = ${thread.id} AND "sender" = 'CUSTOMER'
        AND "createdAt" >= CURRENT_TIMESTAMP - INTERVAL '1 minute'`;
      if (counts.count >= 8n) throw new HttpException('Wait before sending another message.', 429);
      const [created] = await tx.$queryRaw<Message[]>`
        INSERT INTO "SupportChatMessage" ("id", "conversationId", "clientKey", "content", "sender", "baleTextConsent")
        VALUES (${randomUUID()}, ${thread.id}, ${clientKey}, ${content}, 'CUSTOMER', ${consent})
        RETURNING "id", "content", "sender", "createdAt"`;
      if (process.env.SUPPORT_CHAT_BALE_OUTBOX_ENABLED === 'true') {
        await tx.$executeRaw`INSERT INTO "SupportChatNotice" ("id", "sourceMessageId")
          VALUES (${randomUUID()}, ${created.id})`;
      }
      return created;
    });
    return { data: { message } };
  }
}

@Module({ controllers: [SupportChatController, SupportChatStaffController, SupportChatAvailabilityController] })
export class SupportChatModule {}
