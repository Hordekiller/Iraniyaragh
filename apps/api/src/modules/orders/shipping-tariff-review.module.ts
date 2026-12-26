import {Module,type DynamicModule} from '@nestjs/common';
import {AuthModule} from '../auth/auth.module';
import {AuditModule} from '../audit/audit.module';
import {ShippingTariffReviewController} from './shipping-tariff-review.controller';
import {ShippingTariffReviewService} from './shipping-tariff-review.service';
import {requireTariffReviewPolicy,SHIPPING_TARIFF_REVIEW_POLICY,type ShippingTariffReviewPolicy} from './shipping-tariff-review.validation';

// Unregistered by default. No implicit policy, authority evidence, permission
// grant, quote integration, carrier call or customer-facing activation.
@Module({})
export class ShippingTariffReviewModule{
  static register(trustedPolicy:ShippingTariffReviewPolicy):DynamicModule{
    return {module:ShippingTariffReviewModule,imports:[AuthModule,AuditModule],controllers:[ShippingTariffReviewController],providers:[
      {provide:SHIPPING_TARIFF_REVIEW_POLICY,useFactory:()=>requireTariffReviewPolicy(trustedPolicy)},ShippingTariffReviewService,
    ]};
  }
}
