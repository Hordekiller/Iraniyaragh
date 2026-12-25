import { NestFactory } from '@nestjs/core';
import { ConfigService } from '@nestjs/config';
import { Queue, Worker } from 'bullmq';
import { AppModule } from './app.module';
import type { EnvironmentVariables } from './config/environment';
import { HighlightVideoProcessor } from './modules/media/highlight-video-processor.service';
import { ProductMediaImageProcessor } from './modules/media/image-processor.service';
import { ProductMediaCleanupService } from './modules/media/media-cleanup.service';
import { GuestCartService } from './modules/orders/guest-cart.service';
import { OrderCommandService } from './modules/orders/order-command.service';
import { startOrderExpiryRuntime } from './modules/orders/order-expiry-runtime';
import { PrismaService } from './database/prisma.service';
import { OutboxConsumerService } from './modules/outbox/outbox-consumer.service';
import { OutboxRelayService } from './modules/outbox/outbox-relay.service';
import { CustomerSmsDeliveryService } from './modules/notifications/customer-sms-delivery.service';
import { OUTBOX_QUEUE_NAME, OUTBOX_QUEUE_PREFIX } from './modules/outbox/outbox-queue.port';
import { InvoiceAutomationService } from './modules/invoices/invoice-automation.service';
import { InboxCampaignsService } from './modules/notifications/inbox-campaigns.service';
import { funnelConfig, OrderFunnelService } from './modules/orders/order-funnel.service';
import { CommerceAlertsService } from './modules/notifications/commerce-alerts.service';

async function bootstrap(): Promise<void> {
  const app = await NestFactory.createApplicationContext(AppModule, { logger: false });
  const config = app.get(ConfigService<EnvironmentVariables, true>);
  const processor = app.get(ProductMediaImageProcessor);
  const highlightVideo = app.get(HighlightVideoProcessor);
  const cleanup = app.get(ProductMediaCleanupService);
  const guestCarts = app.get(GuestCartService);
  const campaigns = app.get(InboxCampaignsService);
  const alerts = app.get(CommerceAlertsService);
  const outboxConsumer = app.get(OutboxConsumerService);
  const outboxRelay = app.get(OutboxRelayService);
  const customerSms = app.get(CustomerSmsDeliveryService);
  const invoiceAutomation = app.get(InvoiceAutomationService);
  const connection = { url: config.get('REDIS_URL', { infer: true }) };
  const orderExpiry = await startOrderExpiryRuntime({
    redisUrl: connection.url,
    enabled: config.get('ORDER_EXPIRY_ENABLED', { infer: true }),
    prisma: app.get(PrismaService),
    commands: app.get(OrderCommandService),
  });
  const worker = new Worker<{ mediaId: string }>(
    'product-media-processing',
    async job => {
      const finalAttempt = job.attemptsMade + 1 >= (job.opts.attempts ?? 1);
      if (!await highlightVideo.process(job.data.mediaId, finalAttempt)) await processor.process(job.data.mediaId,{finalAttempt});
    },
    {
      connection,
      prefix: 'iranyaragh',
      concurrency: config.get('PRODUCT_MEDIA_WORKER_CONCURRENCY', { infer: true }),
    },
  );
  const maintenanceQueue = new Queue('product-media-maintenance', { connection, prefix: 'iranyaragh' });
  await maintenanceQueue.upsertJobScheduler(
    'periodic-cleanup',
    { every: 15 * 60 * 1000 },
    { name: 'cleanup', data: {}, opts: { removeOnComplete: { count: 100 }, removeOnFail: false } },
  );
  const maintenanceWorker = new Worker(
    'product-media-maintenance',
    async job => {
      if (job.name !== 'cleanup') throw new Error('Unsupported product media maintenance job.');
      await cleanup.sweep();
    },
    { connection, prefix: 'iranyaragh', concurrency: 1 },
  );
  const commerceMaintenanceQueue = new Queue('commerce-maintenance', {
    connection,
    prefix: 'iranyaragh',
  });
  await commerceMaintenanceQueue.upsertJobScheduler(
    'guest-cart-cleanup',
    { every: 15 * 60 * 1000 },
    {
      name: 'guest-cart-cleanup',
      data: {},
      opts: { removeOnComplete: { count: 100 }, removeOnFail: false },
    },
  );
  await commerceMaintenanceQueue.upsertJobScheduler(
    'customer-commerce-alerts',
    { every: 15 * 60 * 1000 },
    { name: 'customer-commerce-alerts', data: {}, opts: {
      attempts: 3,
      backoff: { type: 'exponential', delay: 2_000 },
      removeOnComplete: { count: 100 }, removeOnFail: { count: 100 },
    } },
  );
  await commerceMaintenanceQueue.upsertJobScheduler('customer-inbox-campaigns', { every: 60 * 1000 }, {
    name: 'customer-inbox-campaigns', data: {},
    opts: { attempts: 3, backoff: { type: 'exponential', delay: 2_000 },
      removeOnComplete: { count: 100 }, removeOnFail: { count: 100 } },
  });
  const commerceMaintenanceWorker = new Worker(
    'commerce-maintenance',
    async job => {
      if (job.name === 'customer-inbox-campaigns') {
        try {
          await campaigns.dispatch();
        } catch {
          throw new Error('Inbox campaign dispatch failed.');
        }
        return;
      }
      if (job.name === 'customer-commerce-alerts') {
        try {
          await alerts.dispatch();
        } catch {
          throw new Error('Commerce alert dispatch failed.');
        }
        return;
      }
      if (job.name !== 'guest-cart-cleanup') {
        throw new Error('Unsupported commerce maintenance job.');
      }
      await guestCarts.sweepExpired();
    },
    { connection, prefix: 'iranyaragh', concurrency: 1 },
  );
  const outboxWorker = new Worker<{ eventId: string }>(
    OUTBOX_QUEUE_NAME,
    async job => {
      try {
        if (job.name !== 'deliver' || typeof job.data.eventId !== 'string') {
          throw new Error('Unsupported commerce outbox job.');
        }
        await outboxConsumer.consume(job.data.eventId);
      } catch (error) {
        if (typeof job.data.eventId === 'string') {
          await outboxConsumer.recordFailure(
            job.data.eventId,
            error,
            job.attemptsMade + 1 >= (job.opts.attempts ?? 1),
          );
        }
        // BullMQ retains the failure reason, so never forward raw error text.
        throw new Error('Commerce outbox job failed; inspect lastProcessingErrorCode.');
      }
    },
    { connection, prefix: OUTBOX_QUEUE_PREFIX, concurrency: 4 },
  );
  worker.on('error', () => process.stderr.write('Product media worker infrastructure error.\n'));
  maintenanceWorker.on('error', () => process.stderr.write('Product media maintenance worker error.\n'));
  commerceMaintenanceWorker.on('error', () =>
    process.stderr.write('Commerce maintenance worker error.\n'),
  );
  outboxWorker.on('error', () => process.stderr.write('Commerce outbox worker error.\n'));
  outboxWorker.on('failed', job => {
    if (job && job.attemptsMade >= (job.opts.attempts ?? 1)) {
      process.stderr.write('Commerce outbox processing dead-lettered; inspect database evidence.\n');
    }
  });

  let outboxPass: Promise<void> | null = null;
  const runOutbox = () => {
    if (outboxPass) return;
    outboxPass = outboxRelay.dispatchBatch()
      .then(result => {
        if (result.claimed > 0) {
          process.stdout.write(
            `Outbox relay claimed=${result.claimed} published=${result.published} dead_lettered=${result.deadLettered}\n`,
          );
        }
      })
      .catch(() => { process.stderr.write('Outbox relay pass failed.\n'); })
      .finally(() => { outboxPass = null; });
  };
  const outboxTimer = setInterval(runOutbox, 5_000);
  runOutbox();

  // Paid orders receive their store invoice shortly after payment once an operator has switched the
  // automation on. Each pass is bounded and idempotent; an overlapping pass is skipped, not queued.
  let invoicePass: Promise<void> | null = null;
  const runInvoices = () => {
    if (invoicePass) return;
    invoicePass = invoiceAutomation.sweep()
      .then(result => {
        if (result.considered > 0) {
          process.stdout.write(`Invoice automation considered=${result.considered} issued=${result.issued} published=${result.published} failed=${result.failed}\n`);
        }
      })
      .catch(() => { process.stderr.write('Invoice automation pass failed.\n'); })
      .finally(() => { invoicePass = null; });
  };
  const invoiceTimer = setInterval(runInvoices, 30_000);
  runInvoices();

  let smsPass: Promise<void> | null = null;
  let smsReportPass: Promise<void> | null = null;
  const runSms = () => {
    if (smsPass) return;
    smsPass = customerSms.dispatchBatch()
      .then(result => {
        if (result.claimed > 0) {
          process.stdout.write(`Customer SMS claimed=${result.claimed} accepted=${result.accepted} pending=${result.pending} failed=${result.failed}\n`);
        }
        if (!smsReportPass) smsReportPass = customerSms.reconcileDeliveryBatch()
          .then(reports => { if (reports.checked) process.stdout.write(`Customer SMS receipts checked=${reports.checked} reported=${reports.reported}\n`); })
          .catch(() => { process.stderr.write('Customer SMS receipt check failed.\n'); })
          .finally(() => { smsReportPass = null; });
      })
      .catch(() => { process.stderr.write('Customer SMS delivery pass failed; inspect effect evidence.\n'); })
      .finally(() => { smsPass = null; });
  };
  const smsTimer = setInterval(runSms, 5_000);
  runSms();

  const funnel = app.get(OrderFunnelService);
  let analyticsPass: Promise<void> | null = null;
  const analyticsTimer = funnelConfig(process.env) ? setInterval(() => {
    if (analyticsPass) return;
    analyticsPass = funnel.sweep().catch(() => {
      process.stderr.write('GA4 funnel dispatch pass failed.\n');
    }).finally(() => { analyticsPass = null; });
  }, 15_000) : null;

  let closing = false;
  const close = async () => {
    if (closing) return;
    closing = true;
    clearInterval(outboxTimer);
    if (analyticsTimer) clearInterval(analyticsTimer);
    clearInterval(smsTimer);
    clearInterval(invoiceTimer);
    if (analyticsPass) await analyticsPass;
    await orderExpiry.close();
    await outboxPass;
    await smsPass;
    await smsReportPass;
    await outboxWorker.close();
    await worker.close();
    await maintenanceWorker.close();
    await commerceMaintenanceWorker.close();
    await maintenanceQueue.close();
    await commerceMaintenanceQueue.close();
    await app.close();
  };
  process.once('SIGTERM', () => void close());
  process.once('SIGINT', () => void close());
}

void bootstrap();
