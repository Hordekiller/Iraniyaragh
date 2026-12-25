import { createHash } from "node:crypto";
import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  type OnApplicationBootstrap,
  UnprocessableEntityException,
} from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import type {
  SmsTemplateFields,
  SmsTemplateSettings,
  SmsTemplateSettingsUpdate,
} from "@iranyaragh/contracts";
import { Prisma } from "@prisma/client";
import { advisoryLockIdKey } from "../../common/advisory-lock";
import { PrismaService } from "../../database/prisma.service";
import type { SmsPurpose, SmsTemplateResolver } from "./sms-provider";

const SETTINGS_ID = "customer-sms";
const REQUIRED_FIELDS = [
  "otpTemplateId",
  "orderPaidTemplateId",
  "shipmentDispatchedTemplateId",
  "shipmentDeliveredTemplateId",
] as const;
const STATUS_FIELDS = ["orderCancelledTemplateId", "orderExpiredTemplateId", "orderReadyTemplateId"] as const;
const OPTIONAL_FIELDS = ["shipmentTrackingTemplateId", ...STATUS_FIELDS] as const;
const FIELDS = [...REQUIRED_FIELDS, ...OPTIONAL_FIELDS] as const;
const ENVIRONMENT_FIELDS = [
  "SMS_IR_OTP_TEMPLATE_ID",
  "SMS_IR_ORDER_PAID_TEMPLATE_ID",
  "SMS_IR_SHIPMENT_DISPATCHED_TEMPLATE_ID",
  "SMS_IR_SHIPMENT_DELIVERED_TEMPLATE_ID",
  "SMS_IR_SHIPMENT_TRACKING_TEMPLATE_ID",
  "SMS_IR_ORDER_CANCELLED_TEMPLATE_ID",
  "SMS_IR_ORDER_EXPIRED_TEMPLATE_ID",
  "SMS_IR_ORDER_READY_TEMPLATE_ID",
] as const;
const PURPOSE_FIELD: Record<Exclude<SmsPurpose, "door_quote_approved">, (typeof FIELDS)[number]> = {
  customer_login: "otpTemplateId",
  order_paid: "orderPaidTemplateId",
  shipment_dispatched: "shipmentDispatchedTemplateId",
  shipment_delivered: "shipmentDeliveredTemplateId",
  shipment_tracking: "shipmentTrackingTemplateId",
  order_cancelled: "orderCancelledTemplateId",
  order_expired: "orderExpiredTemplateId",
  order_ready: "orderReadyTemplateId",
};

function hasDistinctTemplates(settings: SmsTemplateFields): boolean {
  const configured = FIELDS.map((field) => settings[field]).filter(
    (value) => typeof value === "number",
  );
  return new Set(configured).size === configured.length;
}

/** Non-secret configuration, read on dispatch so API/worker restarts are unnecessary. */
@Injectable()
export class SmsTemplateSettingsService
  implements SmsTemplateResolver, OnApplicationBootstrap
{
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(ConfigService) private readonly config: ConfigService,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    if (!this.activeRealProvider()) return;
    const settings = await this.read();
    if (REQUIRED_FIELDS.some((field) => settings[field] === null))
      throw new Error(
        "Active SMS delivery requires all four configured templates in Admin or the private environment.",
      );
    if (!hasDistinctTemplates({ ...settings, ...Object.fromEntries(OPTIONAL_FIELDS.map(field => [field, null])) }))
      throw new Error("SMS purposes require distinct approved templates.");
  }

  private activeRealProvider(): boolean {
    return (
      ["staging", "production"].includes(this.config.get("NODE_ENV") ?? "") &&
      this.config.get("SMS_PROVIDER_MODE") !== "disabled"
    );
  }

  private environmentDefaults(): SmsTemplateSettings {
    const defaults = Object.fromEntries(
      FIELDS.map((field, index) => {
        const value = Number(this.config.get(ENVIRONMENT_FIELDS[index]!));
        return [
          field,
          Number.isSafeInteger(value) && value >= 1 && value <= 9_999_999_999
            ? value
            : null,
        ];
      }),
    ) as SmsTemplateFields;
    return { ...defaults, version: 0, updatedAt: null };
  }

  async read(): Promise<SmsTemplateSettings> {
    const row = await this.prisma.smsTemplateSettings.findUnique({
      where: { id: SETTINGS_ID },
    });
    if (!row) return this.environmentDefaults();
    return {
      otpTemplateId:
        row.otpTemplateId === null ? null : Number(row.otpTemplateId),
      orderPaidTemplateId:
        row.orderPaidTemplateId === null
          ? null
          : Number(row.orderPaidTemplateId),
      shipmentDispatchedTemplateId:
        row.shipmentDispatchedTemplateId === null
          ? null
          : Number(row.shipmentDispatchedTemplateId),
      shipmentDeliveredTemplateId:
        row.shipmentDeliveredTemplateId === null
          ? null
          : Number(row.shipmentDeliveredTemplateId),
      ...Object.fromEntries(OPTIONAL_FIELDS.map(field => [field, row[field] === null ? null : Number(row[field])])),
      version: row.version,
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  async resolve(purpose: SmsPurpose): Promise<number | undefined> {
    if (purpose === 'door_quote_approved') {
      const row = await this.prisma.doorCatalogRevision.findFirst({ where: { entityType: 'NOTIFICATION', entityId: 'quote-approved' }, orderBy: { version: 'desc' } });
      return (row?.snapshot as { templateId?: number | null } | undefined)?.templateId ?? undefined;
    }
    const settings = await this.read();
    // An optional misconfigured tracking slot must not prevent established OTP or
    // transactional functionality from starting. Never use a duplicate binding.
    if (OPTIONAL_FIELDS.some(field => field === PURPOSE_FIELD[purpose]) && !hasDistinctTemplates(settings))
      return undefined;
    return settings[PURPOSE_FIELD[purpose]] ?? undefined;
  }

  async resolveOptionalStatuses(): Promise<Partial<Record<SmsPurpose, number>>> {
    const settings = await this.read();
    if (!hasDistinctTemplates(settings)) return {};
    const result: Partial<Record<SmsPurpose, number>> = {};
    for (const purpose of ["order_cancelled", "order_expired", "order_ready"] as const) {
      const id = settings[PURPOSE_FIELD[purpose]];
      if (id != null) result[purpose] = id;
    }
    return result;
  }

  async update(
    actorId: string,
    requestId: string,
    input: SmsTemplateSettingsUpdate,
  ): Promise<SmsTemplateSettings> {
    const keyHash = createHash("sha256")
      .update(`sms-template-settings:${input.idempotencyKey}`)
      .digest("hex");
    const payloadHash = createHash("sha256")
      .update(
        JSON.stringify([
          input.expectedVersion,
          ...REQUIRED_FIELDS.map((field) => input[field]),
          ...(input.shipmentTrackingTemplateId === undefined ? [] : [input.shipmentTrackingTemplateId]),
          ...(STATUS_FIELDS.some(field => input[field] !== undefined)
            ? [["order-status-v1", ...STATUS_FIELDS.filter(field => input[field] !== undefined).map(field => [field, input[field]])]]
            : []),
        ]),
      )
      .digest("hex");
    return this.prisma.$transaction(async (tx) => {
      const [hi, lo] = advisoryLockIdKey("sms-template-settings");
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(${hi}::int, ${lo}::int)`;
      const previous = await tx.smsTemplateCommandRecord.findUnique({
        where: { actorId_keyHash: { actorId, keyHash } },
      });
      if (previous) {
        if (previous.payloadHash !== payloadHash)
          throw new ConflictException({
            code: "CONFLICT",
            message:
              "Idempotency key was reused with different template settings.",
          });
        return { ...Object.fromEntries(OPTIONAL_FIELDS.map(field => [field, null])), ...(previous.responseJson as unknown as SmsTemplateSettings) };
      }
      if (
        this.activeRealProvider() &&
        REQUIRED_FIELDS.some((field) => input[field] === null)
      )
        throw new UnprocessableEntityException({
          code: "OPERATION_UNSUPPORTED",
          message:
            "Disable SMS through deployment configuration before clearing an active template.",
        });
      const row = await tx.smsTemplateSettings.findUnique({ where: { id: SETTINGS_ID } });
      const defaults = this.environmentDefaults();
      const effective = { ...input, ...Object.fromEntries(OPTIONAL_FIELDS.map(field => [
        field, input[field] !== undefined ? input[field] :
          row ? (row[field] === null ? null : Number(row[field])) : defaults[field] ?? null,
      ])) };
      if (!hasDistinctTemplates(effective))
        throw new BadRequestException({
          code: "VALIDATION_ERROR",
          message: "Each SMS purpose requires a distinct approved template ID.",
        });
      if ((row?.version ?? 0) !== input.expectedVersion)
        throw new ConflictException({
          code: "CONFLICT",
          message: "Template settings changed. Reload before editing.",
        });
      const data = {
        otpTemplateId:
          input.otpTemplateId === null ? null : BigInt(input.otpTemplateId),
        orderPaidTemplateId:
          input.orderPaidTemplateId === null
            ? null
            : BigInt(input.orderPaidTemplateId),
        shipmentDispatchedTemplateId:
          input.shipmentDispatchedTemplateId === null
            ? null
            : BigInt(input.shipmentDispatchedTemplateId),
        shipmentDeliveredTemplateId:
          input.shipmentDeliveredTemplateId === null
            ? null
            : BigInt(input.shipmentDeliveredTemplateId),
        ...Object.fromEntries(OPTIONAL_FIELDS.map(field => [field, effective[field] == null ? null : BigInt(effective[field])])),
        version: input.expectedVersion + 1,
      };
      const saved = row
        ? await tx.smsTemplateSettings.update({
            where: { id: SETTINGS_ID },
            data,
          })
        : await tx.smsTemplateSettings.create({
            data: { id: SETTINGS_ID, ...data },
          });
      const response: SmsTemplateSettings = {
        otpTemplateId: input.otpTemplateId,
        orderPaidTemplateId: input.orderPaidTemplateId,
        shipmentDispatchedTemplateId: input.shipmentDispatchedTemplateId,
        shipmentDeliveredTemplateId: input.shipmentDeliveredTemplateId,
        ...Object.fromEntries(OPTIONAL_FIELDS.map(field => [field, effective[field] ?? null])),
        version: saved.version,
        updatedAt: saved.updatedAt.toISOString(),
      };
      await tx.smsTemplateCommandRecord.create({
        data: {
          actorId,
          keyHash,
          payloadHash,
          responseJson: response as Prisma.InputJsonObject,
        },
      });
      await tx.auditLog.create({
        data: {
          actorId,
          requestId,
          action: "sms.templates.updated",
          entityType: "SmsTemplateSettings",
          entityId: SETTINGS_ID,
          metadata: {
            version: saved.version,
            configuredFields: FIELDS.filter((field) => effective[field] !== null),
          },
        },
      });
      return response;
    });
  }
}
