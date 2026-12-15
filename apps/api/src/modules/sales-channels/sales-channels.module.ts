import { Module } from '@nestjs/common';
import { DatabaseModule } from '../../database/database.module';
import { AuditModule } from '../audit/audit.module';
import { CatalogIdempotencyService } from '../catalog/catalog-idempotency.service';
import { SalesChannelsController } from './sales-channels.controller';
import { TorobProductController } from './torob-product.controller';
import { TorobProductService } from './torob-product.service';
import { SalesChannelsService } from './sales-channels.service';

@Module({
  imports: [DatabaseModule, AuditModule],
  controllers: [SalesChannelsController, TorobProductController],
  providers: [SalesChannelsService, CatalogIdempotencyService, TorobProductService],
})
export class SalesChannelsModule {}
