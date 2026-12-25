import { describe, expect, it, vi } from 'vitest';

type MediaJob = { data: { mediaId: string }; attemptsMade: number; opts: { attempts?: number } };
const mock = vi.hoisted(() => ({
  workers: new Map<string, (job: MediaJob) => Promise<void>>(),
  video: vi.fn(), image: vi.fn(), createApp: vi.fn(), expiry: vi.fn(),
}));
vi.mock('@nestjs/core', () => ({ NestFactory: { createApplicationContext: mock.createApp } }));
vi.mock('@nestjs/config', () => ({ ConfigService: class ConfigService {} }));
vi.mock('bullmq', () => ({
  Queue: class { upsertJobScheduler = vi.fn().mockResolvedValue(undefined); close = vi.fn().mockResolvedValue(undefined); },
  Worker: class {
    constructor(name: string, run: (job: MediaJob) => Promise<void>) { mock.workers.set(name, run); }
    on = vi.fn(); close = vi.fn().mockResolvedValue(undefined);
  },
}));
vi.mock('./app.module', () => ({ AppModule: class AppModule {} }));
vi.mock('./modules/media/highlight-video-processor.service', () => ({ HighlightVideoProcessor: class HighlightVideoProcessor {} }));
vi.mock('./modules/media/image-processor.service', () => ({ ProductMediaImageProcessor: class ProductMediaImageProcessor {} }));
vi.mock('./modules/media/media-cleanup.service', () => ({ ProductMediaCleanupService: class ProductMediaCleanupService {} }));
vi.mock('./modules/orders/guest-cart.service', () => ({ GuestCartService: class GuestCartService {} }));
vi.mock('./modules/orders/order-command.service', () => ({ OrderCommandService: class OrderCommandService {} }));
vi.mock('./modules/orders/order-expiry-runtime', () => ({ startOrderExpiryRuntime: mock.expiry }));
vi.mock('./database/prisma.service', () => ({ PrismaService: class PrismaService {} }));
vi.mock('./modules/outbox/outbox-consumer.service', () => ({ OutboxConsumerService: class OutboxConsumerService {} }));
vi.mock('./modules/outbox/outbox-relay.service', () => ({ OutboxRelayService: class OutboxRelayService {} }));
vi.mock('./modules/notifications/customer-sms-delivery.service', () => ({ CustomerSmsDeliveryService: class CustomerSmsDeliveryService {} }));
vi.mock('./modules/invoices/invoice-automation.service', () => ({ InvoiceAutomationService: class InvoiceAutomationService {} }));
vi.mock('./modules/notifications/inbox-campaigns.service', () => ({ InboxCampaignsService: class InboxCampaignsService {} }));
vi.mock('./modules/orders/order-funnel.service', () => ({ funnelConfig: () => false, OrderFunnelService: class OrderFunnelService {} }));
vi.mock('./modules/notifications/commerce-alerts.service', () => ({ CommerceAlertsService: class CommerceAlertsService {} }));

describe('media worker dispatch', () => {
  it('uses the video processor first, falls back only for an unhandled image, and preserves retry semantics', async () => {
    vi.useFakeTimers();
    const signalled = new Set<string>();
    const signalHandlers = new Map<string, () => void>();
    const originalOnce = process.once.bind(process);
    const once = vi.spyOn(process, 'once').mockImplementation((event, listener) => {
      if (event === 'SIGTERM' || event === 'SIGINT') { signalled.add(event); signalHandlers.set(event, listener as () => void); return process; }
      return originalOnce(event, listener);
    });
    try {
      mock.expiry.mockResolvedValue({ close: vi.fn().mockResolvedValue(undefined) });
      const dispatchBatch = vi.fn().mockResolvedValue({ claimed: 0 });
      const sweep = vi.fn().mockResolvedValue({ considered: 0 });
      let finishReport: (result: { checked: number; reported: number }) => void = () => undefined;
      const heldReport = new Promise<{ checked: number; reported: number }>(resolve => { finishReport = resolve; });
      const reconcileDeliveryBatch = vi.fn().mockResolvedValueOnce({ checked: 1, reported: 1 })
        .mockRejectedValueOnce(new Error("private provider error")).mockReturnValueOnce(heldReport)
        .mockResolvedValue({ checked: 0, reported: 0 });
      const close = vi.fn().mockResolvedValue(undefined);
      const config: Record<string, string|number|boolean> = {REDIS_URL:'redis://fixture.invalid',ORDER_EXPIRY_ENABLED:false,PRODUCT_MEDIA_WORKER_CONCURRENCY:1};
      const services: Record<string, unknown> = {
        ConfigService: { get: (key: string) => config[key] },
        HighlightVideoProcessor: { process: mock.video }, ProductMediaImageProcessor: { process: mock.image },
        ProductMediaCleanupService: {}, GuestCartService: {}, OrderCommandService: {}, PrismaService: {}, OutboxConsumerService: {},
        OutboxRelayService: { dispatchBatch }, CustomerSmsDeliveryService: { dispatchBatch, reconcileDeliveryBatch }, InvoiceAutomationService: { sweep },
        InboxCampaignsService: {}, OrderFunnelService: {}, CommerceAlertsService: {},
      };
      mock.createApp.mockResolvedValue({ get: (token: { name: string }) => services[token.name], close });
      await import('./media-worker');
      await vi.waitFor(() => expect(signalled).toEqual(new Set(['SIGTERM','SIGINT'])));
      await vi.waitFor(() => expect(reconcileDeliveryBatch).toHaveBeenCalled());
      await vi.advanceTimersByTimeAsync(5_000);
      await vi.waitFor(() => expect(reconcileDeliveryBatch).toHaveBeenCalledTimes(2));
      const dispatch = mock.workers.get('product-media-processing');
      expect(dispatch).toBeDefined();
      const job = (mediaId: string, attemptsMade: number, attempts?: number): MediaJob => ({ data: { mediaId }, attemptsMade, opts: attempts === undefined ? {} : { attempts } });
      mock.video.mockResolvedValueOnce(true);
      await dispatch!(job('video',0,3));
      expect(mock.video).toHaveBeenLastCalledWith('video',false);
      expect(mock.image).not.toHaveBeenCalled();
      mock.video.mockResolvedValueOnce(false);
      await dispatch!(job('ordinary-image',1,2));
      expect(mock.video).toHaveBeenLastCalledWith('ordinary-image',true);
      expect(mock.image).toHaveBeenLastCalledWith('ordinary-image',{finalAttempt:true});
      mock.video.mockResolvedValueOnce(false);
      await dispatch!(job('no-retry-policy',0));
      expect(mock.video).toHaveBeenLastCalledWith('no-retry-policy',true);
      expect(mock.image).toHaveBeenLastCalledWith('no-retry-policy',{finalAttempt:true});
      mock.video.mockRejectedValueOnce(new Error('MEDIA_SCANNER_UNAVAILABLE'));
      await expect(dispatch!(job('failed-video',0,2))).rejects.toThrow('MEDIA_SCANNER_UNAVAILABLE');
      expect(mock.video).toHaveBeenLastCalledWith('failed-video',false);
      expect(mock.image).toHaveBeenCalledTimes(2);
      await vi.advanceTimersByTimeAsync(5_000);
      await vi.waitFor(() => expect(reconcileDeliveryBatch).toHaveBeenCalledTimes(3));
      await vi.advanceTimersByTimeAsync(5_000);
      expect(reconcileDeliveryBatch).toHaveBeenCalledTimes(3); // in-flight report not overlapped
      signalHandlers.get('SIGTERM')?.();
      await Promise.resolve();
      expect(close).not.toHaveBeenCalled(); // shutdown waits for the existing read
      finishReport({ checked: 0, reported: 0 });
      await vi.waitFor(() => expect(close).toHaveBeenCalledTimes(1));
    } finally { once.mockRestore(); vi.clearAllTimers(); vi.useRealTimers(); }
  });
});
