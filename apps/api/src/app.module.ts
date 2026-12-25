import { NewsletterUnsubscribeModule } from './modules/notifications/newsletter-unsubscribe.module';
import { CustomDoorOrdersModule } from './modules/custom-door-orders/custom-door-orders.module';
import { BlogModule } from './modules/blog/blog.module';
import { ReviewsModule } from './modules/reviews/reviews.module';
import { DiscoveryModule } from './modules/discovery/discovery.module';
import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { ApiFoundationModule } from './common/api-foundation.module';
import { DatabaseModule } from './database/database.module';
import { AuditModule } from './modules/audit/audit.module';
import { AuthModule } from './modules/auth/auth.module';
import { AccessModule } from './modules/access/access.module';
import { CatalogModule } from './modules/catalog/catalog.module';
import { CreditModule } from './modules/credit/credit.module';
import { InvoicesModule } from './modules/invoices/invoices.module';
import { CustomersModule } from './modules/customers/customers.module';
import { SupportChatModule } from './modules/support-chat/support-chat.controller';
import { HealthModule } from './modules/health/health.module';
import { InventoryModule } from './modules/inventory/inventory.module';
import { OrdersModule } from './modules/orders/orders.module';
import { SalesChannelsModule } from "./modules/sales-channels/sales-channels.module";
import { PaymentsModule } from './modules/payments/payments.module';
import { ReturnsModule } from './modules/returns/returns.module';
import { NotificationsModule } from './modules/notifications/notifications.module';
import { SuppliersModule } from './modules/suppliers/suppliers.module';
import { PurchasingModule } from './modules/purchasing/purchasing.module';
import { StocktakeModule } from './modules/stocktake/stocktake.module';
import { validateEnvironment } from './config/environment';
import { RedisModule } from './modules/redis/redis.module';
import { MediaModule } from './modules/media/media.module';
import { ReportsModule } from './modules/reports/reports.module';
import { PromotionsModule } from './modules/promotions/promotions.module';
import { OutboxModule } from './modules/outbox/outbox.module';
import { LoyaltyModule } from './modules/loyalty/loyalty.module';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      cache: true,
      expandVariables: false,
      validate: validateEnvironment,
    }),
    ApiFoundationModule,
    RedisModule,
    DatabaseModule,
    HealthModule,
    AuthModule,
    AccessModule,
    CatalogModule,
    DiscoveryModule,
    BlogModule,
    ReviewsModule,
    MediaModule,
    InventoryModule,
    OrdersModule,
    SalesChannelsModule,
    PromotionsModule,
    CustomDoorOrdersModule,
    PaymentsModule,
    ReturnsModule,
    CustomersModule,
    SupportChatModule,
    CreditModule,
    InvoicesModule,
    NotificationsModule,
    NewsletterUnsubscribeModule,
    SuppliersModule,
    PurchasingModule,
    StocktakeModule,
    ReportsModule,
    OutboxModule,
    LoyaltyModule,
    AuditModule,
  ],
})
export class AppModule {}
