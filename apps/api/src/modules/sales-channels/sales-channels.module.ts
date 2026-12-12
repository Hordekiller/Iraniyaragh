import { Module } from '@nestjs/common';
import { DatabaseModule } from '../../database/database.module';
import { AuditModule } from '../audit/audit.module';
import { CatalogIdempotencyService } from '../catalog/catalog-idempotency.service';
import { SalesChannelsController } from './sales-channels.controller';
import { SalesChannelsService } from './sales-channels.service';

@Module({
  imports: [DatabaseModule, AuditModule],
  controllers: [SalesChannelsController],
  providers: [SalesChannelsService, CatalogIdempotencyService],
})
export class SalesChannelsModule {}
