import { AndroidContinuationController } from './android-continuation.controller';
import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { InventoryModule } from '../inventory/inventory.module';
import { PaymentProviderModule } from './payment-provider.module';
import { PaymentInitiationController } from './payment-initiation.controller';
import { PaymentInitiationService } from './payment-initiation.service';
import { PaymentVerificationService } from './payment-verification.service';
import { ZarinpalCallbackController } from './zarinpal-callback.controller';
import { AdminPaymentReadController } from './admin-payment-read.controller';
import { AdminPaymentReadService } from './admin-payment-read.service';
import { AdminPaymentReconciliationController } from './admin-payment-reconciliation.controller';
import { AdminPaymentReconciliationService } from './admin-payment-reconciliation.service';
import { AdminPaymentRefundController } from './admin-payment-refund.controller';
import { AdminPaymentRefundService } from './admin-payment-refund.service';

@Module({
  imports: [PaymentProviderModule, AuditModule, InventoryModule],
  controllers: [AndroidContinuationController, PaymentInitiationController, ZarinpalCallbackController, AdminPaymentReadController, AdminPaymentReconciliationController, AdminPaymentRefundController],
  exports: [PaymentInitiationService, AdminPaymentRefundService],
  providers: [PaymentInitiationService, PaymentVerificationService, AdminPaymentReadService, AdminPaymentReconciliationService, AdminPaymentRefundService],
})
export class PaymentsModule {}
