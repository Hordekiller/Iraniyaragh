import { Module } from '@nestjs/common';
import { CatalogIdempotencyService } from '../catalog/catalog-idempotency.service';
import { CustomerProjectsController } from './customer-projects.controller';
import { CustomerProjectsService } from './customer-projects.service';
import { PromotionsModule } from '../promotions/promotions.module';
import { CartCouponController } from './cart-coupon.controller';
import { CartCouponService } from './cart-coupon.service';
import { AuditModule } from '../audit/audit.module';
import { AuthModule } from '../auth/auth.module';
import { InventoryModule } from '../inventory/inventory.module';
import { CartController } from './cart.controller';
import { CartMergeController } from './cart-merge.controller';
import { CartService } from './cart.service';
import { CheckoutController } from './checkout.controller';
import { CheckoutService } from './checkout.service';
import { ConfiguredShippingQuoteAdapter } from './configured-shipping-quote.adapter';
import { OrderCommandController } from './order-command.controller';
import { OrderCommandService } from './order-command.service';
import { OrderReadController } from './order-read.controller';
import { OrderFunnelService } from './order-funnel.service';
import { OrderReadService } from './order-read.service';
import { SHIPPING_QUOTE_PORT } from './shipping-quote.port';
import { GuestCartController } from './guest-cart.controller';
import { GuestCartHttpService } from './guest-cart-http.service';
import { GuestCartService } from './guest-cart.service';
import { FulfillmentCommandController } from './fulfillment-command.controller';
import { FulfillmentCommandService } from './fulfillment-command.service';
import { FulfillmentPickController } from './fulfillment-pick.controller';
import { FulfillmentPickService } from './fulfillment-pick.service';
import { ShipmentDispatchController } from './shipment-dispatch.controller';
import { ShipmentDispatchService } from './shipment-dispatch.service';
import { ShipmentDeliveryController } from './shipment-delivery.controller';
import { ShipmentDeliveryService } from './shipment-delivery.service';
import { ShipmentReadController } from './shipment-read.controller';
import { ShipmentReadService } from './shipment-read.service';
import { ShippingCostEvidenceController } from './shipping-cost-evidence.controller';
import { ShippingCostEvidenceService } from './shipping-cost-evidence.service';
import { ShippingCostDocumentReviewController } from './shipping-cost-document-review.controller';
import { ShippingCostDocumentReviewService } from './shipping-cost-document-review.service';
import { StaffOrderController } from './staff-order.controller';
import { StaffOrderService } from './staff-order.service';
import { ShippingSettingsController } from './shipping-settings.controller';
import { CommerceEstimateController } from './commerce-estimate.controller';
import { CommerceEstimateService } from './commerce-estimate.service';
import { DeliveryGeographyController } from './delivery-geography.controller';
import { DeliveryGeographyService } from './delivery-geography.service';
import { ShippingSettingsService } from './shipping-settings.service';
import { ShippingPackageCatalogController } from './shipping-package-catalog.controller';
import { ShippingPackageCatalogService } from './shipping-package-catalog.service';
import { ShippingTariffDraftController } from './shipping-tariff-draft.controller';
import { ShippingTariffDraftService } from './shipping-tariff-draft.service';

@Module({
  imports: [AuditModule, AuthModule, InventoryModule, PromotionsModule],
  controllers: [
    // Static staff sub-routes (`orders/admin/options`) must be registered before
    // the parametric `orders/admin/:id` route in OrderReadController, otherwise
    // Nest matches `/orders/admin/options` as an id and returns 404.
    StaffOrderController,
    OrderReadController,
    OrderCommandController,
    FulfillmentCommandController,
    FulfillmentPickController,
    ShipmentDispatchController,
    ShipmentDeliveryController,
    ShipmentReadController,
    ShippingCostEvidenceController,
    ShippingCostDocumentReviewController,
    CartController,
    CustomerProjectsController,
    CartCouponController,
    CartMergeController,
    GuestCartController,
    CheckoutController,
    ShippingSettingsController,
    ShippingPackageCatalogController,
    ShippingTariffDraftController,
    DeliveryGeographyController,
    CommerceEstimateController,
  ],
  providers: [
    CartService,
    DeliveryGeographyService,
    CommerceEstimateService,
    CustomerProjectsService,
    CatalogIdempotencyService,
    CartCouponService,
    GuestCartService,
    GuestCartHttpService,
    CheckoutService,
    StaffOrderService,
    OrderReadService,
    OrderFunnelService,
    OrderCommandService,
    FulfillmentCommandService,
    FulfillmentPickService,
    ShipmentDispatchService,
    ShipmentDeliveryService,
    ShipmentReadService,
    ShippingCostEvidenceService,
    ShippingCostDocumentReviewService,
    ConfiguredShippingQuoteAdapter,
    ShippingSettingsService,
    ShippingPackageCatalogService,
    ShippingTariffDraftService,
    {
      provide: SHIPPING_QUOTE_PORT,
      useExisting: ConfiguredShippingQuoteAdapter,
    },
  ],
  exports: [GuestCartService, StaffOrderService, ConfiguredShippingQuoteAdapter],
})
export class OrdersModule {}
