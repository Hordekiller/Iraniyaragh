import "reflect-metadata";

import { Module, VersioningType, type INestApplication } from "@nestjs/common";
import { APP_GUARD, NestFactory } from "@nestjs/core";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { ApiFoundationModule } from "../../common/api-foundation.module";
import { AuditLogService } from "../audit/audit-log.service";
import { AuthSessionException } from "../auth/auth-session.service";
import { AuthGuard } from "../auth/auth.guard";
import {
  AuthPrincipalService,
  type AuthPrincipalContext,
} from "../auth/auth-principal.service";
import { FulfillmentCommandController } from "./fulfillment-command.controller";
import { FulfillmentCommandService } from "./fulfillment-command.service";
import { FulfillmentPickController } from './fulfillment-pick.controller';
import { FulfillmentPickService } from './fulfillment-pick.service';
import { ShipmentDispatchController } from './shipment-dispatch.controller';
import { ShipmentDispatchService } from './shipment-dispatch.service';
import { ShipmentDeliveryController } from './shipment-delivery.controller';
import { ShipmentDeliveryService } from './shipment-delivery.service';

const base = {
  sessionId: "fulfillment-session",
  tokenId: "fulfillment-token",
  authenticatedAt: new Date(Date.now() - 30_000),
  accessExpiresAt: new Date(Date.now() + 600_000),
};
const principals: Record<string, AuthPrincipalContext> = {
  customer: {
    ...base,
    userId: "customer-1",
    authenticationLevel: "CUSTOMER_OTP",
    permissions: new Set(),
  },
  staff: {
    ...base,
    userId: "staff-1",
    authenticationLevel: "STAFF_MFA",
    permissions: new Set(["orders.manage"]),
  },
  denied: {
    ...base,
    userId: "staff-2",
    authenticationLevel: "STAFF_MFA",
    permissions: new Set(["orders.read"]),
  },
  shipping: {
    ...base,
    userId: 'shipper-1',
    authenticationLevel: 'STAFF_MFA',
    permissions: new Set(['shipments.manage']),
  },
  staleShipping: {
    ...base,
    authenticatedAt: new Date(Date.now() - 24 * 60 * 60_000),
    userId: 'shipper-1',
    authenticationLevel: 'STAFF_MFA',
    permissions: new Set(['shipments.manage']),
  },
};
const principalService = {
  resolveBearerToken: vi.fn(async (authorization?: string) => {
    const principal = authorization?.startsWith("Bearer ")
      ? principals[authorization.slice(7)]
      : undefined;
    if (!principal) throw new AuthSessionException("AUTH_SESSION_INVALID");
    return principal;
  }),
};
const commands = {
  execute: vi.fn(async (orderId: string, command: string) => ({
    data: {
      fulfillment: {
        orderId,
        status: command === "start" ? "PROCESSING" : "READY_TO_SHIP",
      },
    },
  })),
};
const picks = {
  list: vi.fn(async () => ({ data: { fulfillment: { id: 'fulfillment-1', status: 'PROCESSING' }, items: [] } })),
  record: vi.fn(async (_orderId: string, itemId: string, quantity: number) => ({ data: { pick: { orderItemId: itemId, quantity } } })),
};
const shipments = { dispatch: vi.fn(async () => ({ data: { shipment: { id: 'shipment-1', status: 'SHIPPED' } } })), registerTracking: vi.fn(async () => ({ data: { shipment: { id: 'shipment-1', status: 'SHIPPED' } } })) };
const delivery = { confirm: vi.fn(async () => ({ data: { delivery: { shipmentId: 'shipment-1', status: 'DELIVERED' } } })) };

@Module({
  imports: [ApiFoundationModule],
  controllers: [FulfillmentCommandController, FulfillmentPickController, ShipmentDispatchController, ShipmentDeliveryController],
  providers: [
    { provide: FulfillmentCommandService, useValue: commands },
    { provide: FulfillmentPickService, useValue: picks },
    { provide: ShipmentDispatchService, useValue: shipments },
    { provide: ShipmentDeliveryService, useValue: delivery },
    { provide: AuthPrincipalService, useValue: principalService },
    {
      provide: APP_GUARD,
      useValue: new AuthGuard(
        principalService as unknown as AuthPrincipalService,
        { record: vi.fn(async () => undefined) } as unknown as AuditLogService,
      ),
    },
  ],
})
class TestModule {}

describe("Fulfillment command HTTP authorization", () => {
  let app: INestApplication;
  let baseUrl: string;
  beforeAll(async () => {
    app = await NestFactory.create(TestModule, { logger: false });
    app.setGlobalPrefix("api");
    app.enableVersioning({ type: VersioningType.URI, defaultVersion: "1" });
    await app.listen(0, "127.0.0.1");
    baseUrl = await app.getUrl();
  });
  beforeEach(() => vi.clearAllMocks());
  afterAll(async () => app.close());

  it.each(["start", "ready"] as const)(
    "%s refuses anonymous, customer and unprivileged staff tokens",
    async (command) => {
      const path = `/api/v1/orders/admin/order-1/fulfillment/${command}`;
      expect((await request(path)).status).toBe(401);
      expect((await request(path, "customer")).status).toBe(403);
      expect((await request(path, "denied")).status).toBe(403);
      expect(commands.execute).not.toHaveBeenCalled();
    },
  );

  it("requires a valid key and forwards only the authenticated staff actor", async () => {
    const path = "/api/v1/orders/admin/order-1/fulfillment/start";
    expect((await request(path, "staff", "")).status).toBe(400);
    const response = await request(path, "staff", "key-1");
    expect(response.status, await response.clone().text()).toBe(200);
    expect(commands.execute).toHaveBeenCalledWith(
      "order-1",
      "start",
      expect.objectContaining({ actorId: "staff-1", idempotencyKey: "key-1" }),
    );
  });

  it('guards pick reads and exact-quantity writes at the HTTP boundary', async () => {
    const listPath = '/api/v1/orders/admin/order-1/fulfillment/picks';
    const pickPath = '/api/v1/orders/admin/order-1/fulfillment/items/item-1/pick';
    expect((await request(listPath, undefined, undefined, 'GET')).status).toBe(401);
    expect((await request(listPath, 'customer', undefined, 'GET')).status).toBe(403);
    expect((await request(listPath, 'denied', undefined, 'GET')).status).toBe(200);
    expect((await request(pickPath, 'denied', 'pick-key', 'POST', { quantity: 2 })).status).toBe(403);
    expect((await request(pickPath, 'staff', '', 'POST', { quantity: 2 })).status).toBe(400);
    expect((await request(pickPath, 'staff', 'pick-key', 'POST', { quantity: 0 })).status).toBe(400);
    expect((await request(pickPath, 'staff', 'pick-key', 'POST', { quantity: 2, actorId: 'forged' })).status).toBe(400);
    expect((await request(pickPath, 'staff', 'pick-key', 'POST', { quantity: 2 })).status).toBe(200);
    expect(picks.record).toHaveBeenCalledWith('order-1', 'item-1', 2, expect.objectContaining({ actorId: 'staff-1', idempotencyKey: 'pick-key' }));
  });

  it('requires shipment permission, MFA, idempotency and a valid carrier/tracking payload', async () => {
    const path = '/api/v1/orders/admin/order-1/shipment/dispatch';
    const body = { carrier: 'post', trackingCode: 'PKG-1234' };
    expect((await request(path, undefined, 'key-1', 'POST', body)).status).toBe(401);
    expect((await request(path, 'customer', 'key-1', 'POST', body)).status).toBe(403);
    expect((await request(path, 'staff', 'key-1', 'POST', body)).status).toBe(403);
    expect((await request(path, 'shipping', '', 'POST', body)).status).toBe(400);
    expect((await request(path, 'shipping', 'key-1', 'POST', { ...body, trackingCode: 'bad / code' })).status).toBe(400);
    expect((await request(path, 'shipping', 'key-1', 'POST', { ...body, actorId: 'forged' })).status).toBe(400);
    expect((await request(path, 'shipping', 'key-1', 'POST', body)).status).toBe(200);
    expect(shipments.dispatch).toHaveBeenCalledWith('order-1', body, expect.objectContaining({ actorId: 'shipper-1', idempotencyKey: 'key-1' }));
  });

  it('requires fresh MFA for deferred dispatch while keeping established tracked dispatch available', async () => {
    const path = '/api/v1/orders/admin/order-1/shipment/dispatch';
    const deferred = { carrier: 'post', handoffProofReference: 'RECEIPT-1234' };
    const denied = await request(path, 'staleShipping', 'key-1', 'POST', deferred);
    expect(denied.status).toBe(401);
    expect(await denied.json()).toMatchObject({ code: 'AUTH_REAUTHENTICATION_REQUIRED' });
    expect(shipments.dispatch).not.toHaveBeenCalled();
    expect((await request(path, 'shipping', 'key-1', 'POST', deferred)).status).toBe(200);
    expect((await request(path, 'staleShipping', 'key-2', 'POST', { carrier: 'post', trackingCode: 'PKG-1234' })).status).toBe(200);
  });

  it('guards deferred tracking registration, payload, MFA, permission and idempotency key', async () => {
    const path = '/api/v1/orders/admin/order-1/shipment/tracking';
    const body = { trackingCode: 'PKG-5678' };
    expect((await request(path, undefined, 'key-2', 'POST', body)).status).toBe(401);
    expect((await request(path, 'staleShipping', 'key-2', 'POST', body)).status).toBe(401);
    expect((await request(path, 'customer', 'key-2', 'POST', body)).status).toBe(403);
    expect((await request(path, 'staff', 'key-2', 'POST', body)).status).toBe(403);
    expect((await request(path, 'shipping', '', 'POST', body)).status).toBe(400);
    expect((await request(path, 'shipping', 'key-2', 'POST', { trackingCode: null })).status).toBe(400);
    expect((await request(path, 'shipping', 'key-2', 'POST', { ...body, carrier: 'post' })).status).toBe(400);
    expect((await request(path, 'shipping', 'key-2', 'POST', body)).status).toBe(200);
    expect(shipments.registerTracking).toHaveBeenCalledWith('order-1', body, expect.objectContaining({ actorId: 'shipper-1', idempotencyKey: 'key-2' }));
  });

  it('guards manual delivery confirmation and refuses forged or invalid proof', async () => {
    const path = '/api/v1/orders/admin/order-1/shipment/deliver';
    const body = { proofReference: 'POD-1234' };
    expect((await request(path, undefined, 'key-1', 'POST', body)).status).toBe(401);
    expect((await request(path, 'customer', 'key-1', 'POST', body)).status).toBe(403);
    expect((await request(path, 'staff', 'key-1', 'POST', body)).status).toBe(403);
    expect((await request(path, 'shipping', '', 'POST', body)).status).toBe(400);
    expect((await request(path, 'shipping', 'key-1', 'POST', { proofReference: 'bad / ref' })).status).toBe(400);
    expect((await request(path, 'shipping', 'key-1', 'POST', { ...body, actorId: 'forged' })).status).toBe(400);
    expect((await request(path, 'shipping', 'key-1', 'POST', body)).status).toBe(200);
    expect(delivery.confirm).toHaveBeenCalledWith('order-1', body, expect.objectContaining({ actorId: 'shipper-1', idempotencyKey: 'key-1' }));
  });

  function request(
    path: string,
    token?: string,
    key: string | undefined = "key-1",
    method = 'POST',
    body?: unknown,
  ) {
    return fetch(baseUrl + path, {
      method,
      headers: {
        ...(token ? { authorization: `Bearer ${token}` } : {}),
        ...(key ? { "idempotency-key": key } : {}),
        ...(body ? { 'content-type': 'application/json' } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
  }
});
