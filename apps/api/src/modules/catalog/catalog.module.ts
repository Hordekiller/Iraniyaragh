import { PageIntroService } from './page-intro.service';
import { ProductComplementsController } from './product-complements.controller';
import { ProductComplementsService } from './product-complements.service';
import { SearchAdminService } from '../search/search-admin.service';
import { SearchEngine } from '../search/search-engine.service';
import { SearchController } from '../search/search.controller';
import { AuthModule } from '../auth/auth.module';
import { WishlistController } from './wishlist.controller';
import { WishlistService } from './wishlist.service';
import { ShopController } from './shop.controller';
import { ShopService } from './shop.service';
import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { CatalogController } from './catalog.controller';
import { CatalogService } from './catalog.service';
import { CatalogIdempotencyService } from './catalog-idempotency.service';
import { CatalogImportService } from './catalog-import.service';
import { HomepageCollectionsController } from './homepage-collections.controller';
import { HomepageCollectionsService } from './homepage-collections.service';
import { HomepageBannersController } from './homepage-banners.controller';
import { HomepageHighlightsService } from './homepage-highlights.service';
import { HomepageHighlightsController } from './homepage-highlights.controller';
import { HomepageBannersService } from './homepage-banners.service';
import { StorefrontHelperController } from './storefront-helper.controller';
import { StorefrontHelperService } from './storefront-helper.service';
import { StorefrontContactsController } from './storefront-contacts.controller';
import { StorefrontContactsService } from './storefront-contacts.service';
import { HomepageHeroController } from './homepage-hero.controller';
import { HomepageHeroService } from './homepage-hero.service';
import { SeoPagesController } from './seo-pages.controller';
import { SeoPagesService } from './seo-pages.service';
import { SeoAuditController } from './seo-audit.controller';
import { SeoAuditService } from './seo-audit.service';
import { SeoBulkController } from './seo-bulk.controller';
import { SeoBulkService } from './seo-bulk.service';

@Module({ imports: [AuditModule, AuthModule], controllers: [ProductComplementsController, SearchController, WishlistController, ShopController, CatalogController, SeoPagesController, SeoAuditController, SeoBulkController, HomepageCollectionsController, HomepageBannersController, HomepageHighlightsController, HomepageHeroController, StorefrontHelperController, StorefrontContactsController], providers: [PageIntroService, ProductComplementsService, SearchAdminService, SearchEngine, WishlistService, ShopService, CatalogService, SeoPagesService, SeoAuditService, SeoBulkService, CatalogIdempotencyService, CatalogImportService, HomepageCollectionsService, HomepageBannersService, HomepageHighlightsService, HomepageHeroService, StorefrontHelperService, StorefrontContactsService], exports: [HomepageHighlightsService, CatalogService, CatalogImportService, CatalogIdempotencyService] })
export class CatalogModule {}
