import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { InventoryService } from './inventory.service';
import { InventoryController } from './inventory.controller';
import { PublicInventoryController } from './public-inventory.controller';
import { InventoryCostPolicyService } from './inventory-cost-policy.service';
import { InventoryCostPolicyController } from './inventory-cost-policy.controller';

import { ReceiptCostEvidenceReportService } from './receipt-cost-evidence-report.service';
import { ReceiptCostEvidenceReportController } from './receipt-cost-evidence-report.controller';

@Module({
  imports: [AuditModule],
  providers: [InventoryService, InventoryCostPolicyService, ReceiptCostEvidenceReportService],
  controllers: [InventoryController, PublicInventoryController, InventoryCostPolicyController, ReceiptCostEvidenceReportController],
  exports: [InventoryService],
})
export class InventoryModule {}
