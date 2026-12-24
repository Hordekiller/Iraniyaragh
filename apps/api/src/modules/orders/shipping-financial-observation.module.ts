import { Module, type DynamicModule } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AuthModule } from '../auth/auth.module';
import { AuditModule } from '../audit/audit.module';
import { ShippingFinancialObservationController } from './shipping-financial-observation.controller';
import { ShippingFinancialObservationService } from './shipping-financial-observation.service';
import { ShippingFinancialObservationReportService } from './shipping-financial-observation-report.service';
import { requireShippingObservationPolicy, SHIPPING_FINANCIAL_OBSERVATION_POLICY, type ShippingFinancialObservationPolicy } from './shipping-financial-observation.validation';

/**
 * Empty when imported without register(): no HTTP controller exists.
 * Do not register until business caps, documentary workflow, staff roles, API
 * contracts and isolated staging have been separately accepted. No default
 * config, no automatic feature activation, no money movement.
 */
@Module({})
export class ShippingFinancialObservationModule {
  static register(approvedPolicy: ShippingFinancialObservationPolicy): DynamicModule {
    return { module: ShippingFinancialObservationModule, imports: [AuthModule, AuditModule],
      controllers: [ShippingFinancialObservationController], providers: [
        { provide: SHIPPING_FINANCIAL_OBSERVATION_POLICY, inject: [ConfigService], useFactory: (config: ConfigService) => {
          const policy = requireShippingObservationPolicy(approvedPolicy);
          // Never authorize production-mode observations on a sandbox gateway,
          // or vice versa. Explicit disabled provider fails closed.
          if (config.get<string>('PAYMENT_PROVIDER_MODE') !== policy.gatewayEnvironment) {
            return requireShippingObservationPolicy(null);
          }
          return Object.freeze(policy);
        } },
        ShippingFinancialObservationService, ShippingFinancialObservationReportService,
      ] };
  }
}
