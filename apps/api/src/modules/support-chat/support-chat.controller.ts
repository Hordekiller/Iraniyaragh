import { randomUUID } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { BadRequestException, Body, ConflictException, Controller, Get, Header, HttpException, Module, NotFoundException, Post } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service';
import { CurrentPrincipal, RequireAuthentication, RequireLiveSession } from '../auth/auth.guard';
import type { AuthPrincipalContext } from '../auth/auth-principal.service';
import { parseSupportChatMessage } from './support-chat-message';
import { baleTextCutover, safeBaleBody } from './support-chat-bale-text';
import { baleSupportContactCurrent, baleSupportContactMarker, currentSupportMobile,
  hasCurrentSupportContact, type SupportContactRow } from './support-chat-bale-contact';
import { baleOwnerTestRequested, commissioningMobile, ownerContactRoutingVersion, ownerWindowActive,
  ownerWindowFor, verifiedOwnerContact } from './support-chat-bale-owner-test';
import { SupportChatStaffController } from './support-chat-staff.controller';
import { SupportChatAvailabilityController } from './support-chat-availability.controller';
import { BaleOperatorModule } from './bale-operator.controller';
import { readPanelConfig } from './bale-operator-init';
import { balePanelContactGeneration } from './bale-panel-contact';
import { AuthModule } from '../auth/auth.module';
import { AuditModule } from '../audit/audit.module';
import { EnvironmentMediaMalwareScanner, PRODUCT_MEDIA_MALWARE_SCANNER } from '../media/malware-scanner.port';
import { SupportChatImageService, SUPPORT_CHAT_IMAGE_PANEL_READER, supportImagesEnabled } from './support-chat-images';
import { SupportChatImageCustomerController, SupportChatImageStaffController } from './support-chat-image.controller';

const contactRequired = () => !baleOwnerTestRequested() && process.env.SUPPORT_CHAT_CONTACT_REQUIRED === 'true';
type Contact = { name: string; mobile: string };

export function parseContact(value: unknown): Contact {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).length !== 2 ||
      !Object.hasOwn(value, 'name') || !Object.hasOwn(value, 'mobile')) throw new BadRequestException('Invalid support contact.');
  const { name, mobile } = value as Record<string, unknown>;
  if (typeof name !== 'string' || name.length > 100 || !/^[\p{L}\p{M}][\p{L}\p{M} \u200c'’-]{1,99}$/u.test(name.trim()) ||
      typeof mobile !== 'string' || !/^\+?[0-9]{10,13}$/.test(mobile) || mobile.length > 13) {
    throw new BadRequestException('Invalid support contact.');
  }
  return { name: name.trim(), mobile };
}

type Message = { id: string; createdAt: Date; content: string; sender: 'CUSTOMER' | 'OPERATOR'; hasImage?: boolean };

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
      ${supportImagesEnabled() ? Prisma.sql`, EXISTS (SELECT 1 FROM "SupportChatImage" i WHERE i."messageId" = m."id") AS "hasImage"` : Prisma.empty}
      FROM "SupportChatMessage" AS m
      JOIN "SupportConversation" AS c ON c."id" = m."conversationId"
      WHERE c."ownerId" = ${principal.userId}
      ORDER BY m."createdAt" DESC, m."id" DESC LIMIT 50`;
    const ownerWindow = ownerWindowFor(principal.userId);
    const required = contactRequired() || ownerWindow !== null;
    const [current] = required ? await this.prisma.$queryRaw<SupportContactRow[]>`
      SELECT u."mobile", u."isMobileVerified", u."mobileVerifiedAt", u."status", u."deletedAt", c."contactName", c."contactMobile"
      FROM "User" u LEFT JOIN "SupportConversation" c ON c."ownerId" = u."id" WHERE u."id" = ${principal.userId}` : [];
    const verified = ownerWindow ? verifiedOwnerContact(current) : null;
    const verifiedMobile = ownerWindow ? verified?.mobile ?? null : currentSupportMobile(current);
    const currentRegistration = ownerWindow
      ? Boolean(current?.contactName && verified && commissioningMobile(current.contactMobile) === verified.mobile)
      : hasCurrentSupportContact(current, verifiedMobile);
    const imageUploadAvailable = supportImagesEnabled() && currentRegistration &&
      Boolean(await readPanelConfig().catch(() => null));
    return { data: { messages: rows.reverse(),
      ...(imageUploadAvailable ? { imageUploadAvailable: true } : {}),
      ...(required ? { contact: { required: !currentRegistration, verifiedMobile } } : {}) } };
  }

  @Post()
  @Header('Cache-Control', 'private, no-store')
  async append(@CurrentPrincipal() principal: AuthPrincipalContext, @Body() body: unknown) {
    requireFeature();
    const payload = body as Record<string, unknown> | null;
    const hasContact = payload && Object.hasOwn(payload, 'contact');
    const copy = hasContact ? Object.fromEntries(Object.entries(payload).filter(([key]) => key !== 'contact')) : body;
    const ownerWindow = ownerWindowFor(principal.userId);
    const required = contactRequired() || ownerWindow !== null;
    if (hasContact && !required) throw new BadRequestException('Support contact intake is disabled.');
    const contact = hasContact ? parseContact(payload.contact) : null;
    const { clientKey, content } = parseSupportChatMessage(copy);
    const cutover = baleOwnerTestRequested() ? null : baleTextCutover();
    // The operator panel and external message relay are separate policies.
    // Read the small private readiness config outside the write transaction;
    // missing/inactive config leaves the site conversation unchanged.
    const panel = required && !ownerWindow ? await readPanelConfig().catch(() => null) : null;
    const message = await this.prisma.$transaction(async tx => {
      await tx.$executeRaw`INSERT INTO "SupportConversation" ("id", "ownerId")
        VALUES (${randomUUID()}, ${principal.userId}) ON CONFLICT ("ownerId") DO NOTHING`;
      const [thread] = await tx.$queryRaw<{ id: string }[]>`
        SELECT "id" FROM "SupportConversation" WHERE "ownerId" = ${principal.userId} FOR UPDATE`;
      let verifiedForOwner: ReturnType<typeof verifiedOwnerContact> = null;
      if (ownerWindow) {
        const [current] = await tx.$queryRaw<{
          mobile: string | null; isMobileVerified: boolean; mobileVerifiedAt: Date | null; status: string;
          contactName: string | null; contactMobile: string | null;
        }[]>`
          SELECT u."mobile", u."isMobileVerified", u."mobileVerifiedAt", u."status", c."contactName", c."contactMobile"
          FROM "User" u JOIN "SupportConversation" c ON c."ownerId" = u."id"
          WHERE c."id" = ${thread.id} AND u."id" = ${ownerWindow.userId} FOR UPDATE OF u`;
        const verified = verifiedOwnerContact(current);
        const registered = current?.contactName && verified && commissioningMobile(current.contactMobile) === verified.mobile;
        if (!verified || (contact && commissioningMobile(contact.mobile) !== verified.mobile) || (!registered && !contact)) {
          throw new BadRequestException('Confirm the verified account mobile and enter your name.');
        }
        // Our transaction already holds the conversation row lock. After a
        // change, only explicit reconfirmation can replace the stale snapshot.
        if (!registered && contact) await tx.$executeRaw`
          UPDATE "SupportConversation" SET "contactName" = ${contact.name}, "contactMobile" = ${verified.mobile}
          WHERE "id" = ${thread.id} AND "ownerId" = ${ownerWindow.userId}`;
        verifiedForOwner = verified;
      } else if (required) {
        // The thread row is already held exclusively; keep the verified account
        // contact stable through registration and the message/outbox commit.
        const [owner] = await tx.$queryRaw<SupportContactRow[]>`
          SELECT u."mobile", u."isMobileVerified", u."mobileVerifiedAt", u."status", u."deletedAt", c."contactName", c."contactMobile"
          FROM "User" u JOIN "SupportConversation" c ON c."ownerId" = u."id"
          WHERE c."id" = ${thread.id} AND u."id" = ${principal.userId} FOR SHARE OF u`;
        const mobile = currentSupportMobile(owner);
        const registered = hasCurrentSupportContact(owner, mobile);
        if (!mobile || (contact && contact.mobile !== mobile) || (!registered && !contact)) {
          throw new BadRequestException('Confirm the verified account mobile and enter your name.');
        }
        if (!registered && contact) await tx.$executeRaw`
          UPDATE "SupportConversation" SET "contactName" = ${contact.name}, "contactMobile" = ${mobile}
          WHERE "id" = ${thread.id} AND "ownerId" = ${principal.userId}`;
      }
      const [existing] = await tx.$queryRaw<Message[]>`
        SELECT "id", "content", "sender", "createdAt" FROM "SupportChatMessage"
        WHERE "conversationId" = ${thread.id} AND "clientKey" = ${clientKey}`;
      if (existing) {
        if (existing.content !== content) throw new ConflictException('This key already belongs to a different message.');
        return { id: existing.id, content: existing.content, sender: existing.sender, createdAt: existing.createdAt };
      }
      const [counts] = await tx.$queryRaw<{ count: bigint }[]>`
        SELECT count(*) AS count FROM "SupportChatMessage"
        WHERE "conversationId" = ${thread.id} AND "sender" = 'CUSTOMER'
        AND "createdAt" >= (CURRENT_TIMESTAMP AT TIME ZONE 'UTC') - INTERVAL '1 minute'`;
      if (counts.count >= 8n) throw new HttpException('Wait before sending another message.', 429);
      const now = Date.now();
      const id = randomUUID();
      const safe = (ownerWindow || cutover) && safeBaleBody(content);
      const routingVersion = ownerWindowActive(ownerWindow, now) && verifiedForOwner && safe
        ? Prisma.sql`${ownerContactRoutingVersion(ownerWindow, verifiedForOwner)}::text`
        : required && !ownerWindow && safe && cutover && cutover.getTime() <= now
          ? Prisma.sql`(
            SELECT ${baleSupportContactMarker(id, cutover)}
            FROM "SupportConversation" c JOIN "User" u ON u."id" = c."ownerId"
            WHERE c."id" = ${thread.id} AND u."id" = ${principal.userId} AND ${baleSupportContactCurrent}
          )`
          : Prisma.sql`NULL::text`;
      const panelGeneration = panel ? Prisma.sql`(
        SELECT ${balePanelContactGeneration({ notBefore: panel.notBefore, panelRevision: panel.revision })}
        FROM "SupportConversation" c JOIN "User" u ON u."id" = c."ownerId"
        WHERE c."id" = ${thread.id} AND u."id" = ${principal.userId} AND ${baleSupportContactCurrent}
          AND CURRENT_TIMESTAMP >= ${panel.notBefore}::timestamptz
      )` : Prisma.sql`NULL::text`;
      const [created] = await tx.$queryRaw<Message[]>`
        INSERT INTO "SupportChatMessage" ("id", "conversationId", "clientKey", "content", "sender", "baleTextRoutingVersion", "balePanelContactGeneration", "createdAt")
        VALUES (${id}, ${thread.id}, ${clientKey}, ${content}, 'CUSTOMER', ${routingVersion}, ${panelGeneration}, CURRENT_TIMESTAMP AT TIME ZONE 'UTC')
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

@Module({
  imports: [BaleOperatorModule, AuthModule, AuditModule],
  controllers: [SupportChatController, SupportChatStaffController, SupportChatAvailabilityController,
    SupportChatImageCustomerController, SupportChatImageStaffController],
  providers: [SupportChatImageService, EnvironmentMediaMalwareScanner,
    { provide: PRODUCT_MEDIA_MALWARE_SCANNER, useExisting: EnvironmentMediaMalwareScanner },
    { provide: SUPPORT_CHAT_IMAGE_PANEL_READER, useValue: readPanelConfig }],
})
export class SupportChatModule {}
