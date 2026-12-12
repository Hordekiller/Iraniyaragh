import { Module } from '@nestjs/common';
import { DatabaseModule } from '../../database/database.module';
import { AuditModule } from '../audit/audit.module';
import { CatalogIdempotencyService } from '../catalog/catalog-idempotency.service';
import { LoyaltyAdminController, LoyaltyCustomerController } from './loyalty.controller';
import { LoyaltyService } from './loyalty.service';

@Module({
  imports: [AuditModule, DatabaseModule],
  controllers: [LoyaltyAdminController, LoyaltyCustomerController],
  providers: [LoyaltyService, CatalogIdempotencyService],
})
export class LoyaltyModule {}
