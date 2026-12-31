import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { CONTENT_HTML_LIMIT_UTF16 } from '../content/content-sanitizer';
import { ArrayUnique, ArrayMaxSize, IsArray, IsBoolean, IsDateString, IsDefined, IsEnum, IsIn, IsInt, IsNotIn, IsObject, IsOptional, IsString, Matches, Max, MaxLength, Min, MinLength, ValidateIf, ValidateNested } from 'class-validator';

import type { ProductBrandUpdateRequest, ProductSlugUpdateRequest, ShippingClass, SkuPackingOrientation, SkuPackingStacking, SkuPackingMixing } from '@iranyaragh/contracts';

const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/u;
const AMOUNT = /^\d{1,15}$/u;
const ATTRIBUTE_CODE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/u;

export class MoneyDto {
  @IsString() @Matches(AMOUNT) amount!: string;
  @IsString() @IsIn(['IRR']) currency!: 'IRR';
}

export class SeoMetadataDto {
  @ApiPropertyOptional({ type: String, nullable: true }) @IsOptional() @IsString() @MaxLength(90) seoTitle?: string | null;
  @ApiPropertyOptional({ type: String, nullable: true }) @IsOptional() @IsString() @MaxLength(250) seoDescription?: string | null;
  @ApiPropertyOptional({ type: String, nullable: true }) @IsOptional() @IsString() @MaxLength(120) seoFocusKeyword?: string | null;
  @ApiPropertyOptional({ type: String, nullable: true }) @IsOptional() @IsString() @MaxLength(90) seoOgTitle?: string | null;
  @ApiPropertyOptional({ type: String, nullable: true }) @IsOptional() @IsString() @MaxLength(250) seoOgDescription?: string | null;
}

export class CatalogImageDto extends SeoMetadataDto {
  @ApiPropertyOptional({ type: String, nullable: true }) @IsOptional() @IsString() @MaxLength(128) imageAssetId?: string | null;
  @ApiPropertyOptional({ type: String, nullable: true }) @IsOptional() @IsString() @MaxLength(200) imageAlt?: string | null;
  @ApiPropertyOptional({ type: Number }) @IsOptional() @IsInt() @Min(0) shopOrder?: number;
  @ApiPropertyOptional({ type: Boolean }) @IsOptional() @IsBoolean() shopFeatured?: boolean;
}

export class SeoFaqEntryDto {
  @ApiProperty({ type: String }) @IsString() @MinLength(5) @MaxLength(200) question!: string;
  @ApiProperty({ type: String }) @IsString() @MinLength(10) @MaxLength(1000) answer!: string;
}

export class CategoryGuideQueryDto {
  @IsOptional() @IsString() @MaxLength(80) q?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100_000) page = 1;
}

class CategoryGuideDto {
  @ApiProperty({ type: String, maxLength: 64 }) @IsString() @Matches(/^[A-Za-z0-9_-]{1,64}$/u) postId!: string;
  @ApiPropertyOptional({ nullable: true, maxLength: 160, type: String })
  @IsOptional() @IsString() @MaxLength(160) label?: string | null;
}

class CategoryFieldsDto extends CatalogImageDto {
  @ApiPropertyOptional({ type: String, nullable: true }) @IsOptional() @IsString() @MaxLength(1000) seoIntro?: string | null;
  @ApiPropertyOptional({ type: String, nullable: true }) @IsOptional() @IsString() @MaxLength(CONTENT_HTML_LIMIT_UTF16) seoBodyHtml?: string | null;
  @ApiPropertyOptional({ type: [SeoFaqEntryDto] }) @IsOptional() @IsArray() @ArrayMaxSize(12) @ValidateNested({ each: true }) @Type(() => SeoFaqEntryDto) seoFaq?: SeoFaqEntryDto[];
  @ApiPropertyOptional({ type: [CategoryGuideDto], maxItems: 24, description: 'Ordered published articles. Omit to preserve, [] to clear.' })
  @ValidateIf((_, value) => value !== undefined) @IsArray() @IsObject({ each: true }) @ArrayMaxSize(24)
  @ArrayUnique((guide: CategoryGuideDto) => guide?.postId)
  @ValidateNested({ each: true }) @Type(() => CategoryGuideDto) guides?: CategoryGuideDto[];
}

export class CategoryCreateDto extends CategoryFieldsDto {
  @ApiProperty({ type: String }) @IsString() @MaxLength(150) name!: string;
  @ApiProperty({ type: String }) @IsString() @Matches(SLUG) @MaxLength(150) slug!: string;
  @ApiPropertyOptional({ type: String }) @IsOptional() @IsString() @MaxLength(128) parentId?: string;
}

export class CategoryUpdateDto extends CategoryFieldsDto {
  @ApiPropertyOptional({ type: String }) @IsOptional() @IsString() @MaxLength(150) name?: string;
  @ApiPropertyOptional({ type: String }) @IsOptional() @IsString() @Matches(SLUG) @MaxLength(150) slug?: string;
  @ApiPropertyOptional({ type: String, nullable: true }) @IsOptional() @IsString() @MaxLength(128) parentId?: string | null;
}

export class CategoryHistoricalAliasDto {
  @ApiProperty({ maxLength: 150 }) @IsString() @Matches(SLUG) @MaxLength(150) slug!: string;
  @ApiProperty({ minLength: 12, maxLength: 500 }) @IsString() @MinLength(12) @MaxLength(500) evidence!: string;
}

export class CategoryAliasRevokeDto {
  @ApiProperty({ minLength: 12, maxLength: 500 }) @IsString() @MinLength(12) @MaxLength(500) reason!: string;
}

export class BrandCreateDto extends CatalogImageDto {
  @IsString() @MaxLength(150) name!: string;
  @IsString() @Matches(SLUG) @MaxLength(150) slug!: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(1000) seoIntro?: string | null;
}

export class BrandUpdateDto extends CatalogImageDto {
  @IsOptional() @IsString() @MaxLength(150) name?: string;
  @IsOptional() @IsString() @Matches(SLUG) @MaxLength(150) slug?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(1000) seoIntro?: string | null;
}

export class ProductVariantDto {
  @IsString() @MaxLength(100) sku!: string;
  @IsOptional() @IsString() @MaxLength(100) barcode?: string;
  @IsOptional() @IsString() @MaxLength(150) title?: string;
  @ApiPropertyOptional({ type: MoneyDto, nullable: true, description: 'Null or omitted means purchase cost is unknown; it is not zero.' })
  @IsOptional() @ValidateNested() @Type(() => MoneyDto) costPrice?: MoneyDto | null;
  @IsDefined() @ValidateNested() @Type(() => MoneyDto) salePrice!: MoneyDto;
  @IsOptional() @IsInt() @Min(0) weightGrams?: number;
  @IsOptional() @IsBoolean() isActive?: boolean;
}

export class ProductCreateDto extends SeoMetadataDto {
  @IsString() @MaxLength(250) name!: string;
  @IsString() @Matches(SLUG) @MaxLength(250) slug!: string;
  @IsOptional() @IsString() @MaxLength(CONTENT_HTML_LIMIT_UTF16) description?: string;
  @IsOptional() @IsString() @MaxLength(128) brandId?: string;
  @IsOptional() @IsString() @MaxLength(128) categoryId?: string;
  @IsOptional() @IsEnum(['DRAFT']) status?: 'DRAFT';
  @IsOptional() @ValidateNested({ each: true }) @Type(() => ProductVariantDto) variants?: ProductVariantDto[];
}

export class ProductSlugUpdateDto implements ProductSlugUpdateRequest {
  @ApiProperty({ type: String, maxLength: 250, pattern: SLUG.source, example: 'gray-duct-tape' })
  @IsString() @Matches(SLUG) @MaxLength(250) slug!: string;

  @ApiProperty({ type: Number, minimum: 1 })
  @IsInt() @Min(1) expectedVersion!: number;
}

export class ProductBrandUpdateDto implements ProductBrandUpdateRequest {
  @ApiProperty({ type: String, nullable: true, maxLength: 128, pattern: '^[A-Za-z0-9_-]{1,128}$', description: 'Existing public brand identifier; null explicitly clears an incorrect association.' })
  @ValidateIf((_object, value) => value !== null) @IsDefined() @IsString() @Matches(/^[A-Za-z0-9_-]{1,128}$/u)
  brandId!: string | null;

  @ApiProperty({ type: Number, minimum: 1 })
  @IsInt() @Min(1) expectedVersion!: number;
}

export class ProductSeoUpdateDto extends SeoMetadataDto {
  @IsInt() @Min(1) expectedVersion!: number;
}

export class ProductDescriptionDto {
  @IsOptional() @IsString() @MaxLength(CONTENT_HTML_LIMIT_UTF16) description?: string | null;
  @IsInt() @Min(0) expectedVersion!: number;
}

export class ProductAttributeConfigurationDto {
  @IsString() @MaxLength(40) attributeCode!: string;
  @IsBoolean() isVariantAxis!: boolean;
  @IsOptional() @IsBoolean() isRequired?: boolean;
}

export class ProductAttributeConfigurationUpdateDto {
  @IsInt() @Min(1) expectedVersion!: number;
  @IsArray() @ValidateNested({ each: true }) @Type(() => ProductAttributeConfigurationDto) configurations!: ProductAttributeConfigurationDto[];
}

export class VariantGeneratePreviewDto {
  @IsObject() optionSelection!: Record<string, string[]>;
}

export class VariantGenerateDto extends VariantGeneratePreviewDto {
  @ApiPropertyOptional({ type: MoneyDto, nullable: true, description: 'Null or omitted means purchase cost is unknown; it is not zero.' })
  @IsOptional() @ValidateNested() @Type(() => MoneyDto) costPrice?: MoneyDto | null;
  @IsDefined() @ValidateNested() @Type(() => MoneyDto) salePrice!: MoneyDto;
  @IsOptional() @IsString() @MaxLength(150) titlePattern?: string;
}

export class ProductListQueryDto {
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page = 1;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) perPage = 25;
  @IsOptional() @IsString() @MaxLength(150) search?: string;
  @IsOptional() @IsEnum(['DRAFT', 'PUBLISHED', 'ARCHIVED']) status?: 'DRAFT' | 'PUBLISHED' | 'ARCHIVED';
  @IsOptional() @IsString() brandId?: string;
  @IsOptional() @IsString() categoryId?: string;
  @IsOptional() @IsEnum(['name', 'createdAt', 'updatedAt', 'popular', 'price', 'relevance']) sortBy: 'name' | 'createdAt' | 'updatedAt' | 'popular' | 'price' | 'relevance' = 'createdAt';
  @IsOptional() @IsString() @Matches(AMOUNT) minPrice?: string;
  @IsOptional() @IsString() @Matches(AMOUNT) maxPrice?: string;
  @IsOptional() @IsIn(['true', 'false']) available?: string;
  @IsOptional() @IsIn(['true', 'false']) discounted?: string;
  @IsOptional() @IsString() @MaxLength(10040) slugs?: string;
  @IsOptional() @IsString() @MaxLength(3200) ids?: string;
  @IsOptional() @IsString() @MaxLength(2000) attributes?: string;
  @IsOptional() @IsEnum(['asc', 'desc']) sortDir: 'asc' | 'desc' = 'desc';
}

export class AdminProductListQueryDto extends ProductListQueryDto {
  @IsOptional() @IsIn(['MISSING_LOGISTICS', 'MISSING_PACKING', 'MISSING_EITHER']) logisticsCompleteness?: 'MISSING_LOGISTICS' | 'MISSING_PACKING' | 'MISSING_EITHER';
}

export class ProductStatusDto {
  @IsEnum(['publish', 'unpublish', 'archive']) action!: 'publish' | 'unpublish' | 'archive';
}

export class AttributeOptionCreateDto {
  @IsString() @MinLength(2) @Matches(ATTRIBUTE_CODE) @MaxLength(40) @IsNotIn(['new', 'edit', 'all']) code!: string;
  @IsString() @MaxLength(150) label!: string;
  @IsOptional() @IsEnum(['ACTIVE', 'INACTIVE']) status?: 'ACTIVE' | 'INACTIVE';
}

export class AttributeDefinitionCreateDto {
  @IsString() @MinLength(2) @Matches(ATTRIBUTE_CODE) @MaxLength(40) @IsNotIn(['new', 'edit', 'all']) code!: string;
  @IsString() @MaxLength(150) name!: string;
  @IsOptional() @IsString() @MaxLength(10_000) description?: string;
  @IsOptional() @IsEnum(['ACTIVE', 'INACTIVE']) status?: 'ACTIVE' | 'INACTIVE';
  @IsOptional() @ValidateNested({ each: true }) @Type(() => AttributeOptionCreateDto) options?: AttributeOptionCreateDto[];
}

export class AttributeDefinitionUpdateDto {
  @IsOptional() @IsString() @MaxLength(150) name?: string;
  @IsOptional() @IsString() @MaxLength(10_000) description?: string | null;
  @IsOptional() @IsEnum(['ACTIVE', 'INACTIVE']) status?: 'ACTIVE' | 'INACTIVE';
  @IsInt() @Min(0) expectedVersion!: number;
}

export class AttributeOptionUpdateDto {
  @IsOptional() @IsString() @MaxLength(150) label?: string;
  @IsOptional() @IsEnum(['ACTIVE', 'INACTIVE']) status?: 'ACTIVE' | 'INACTIVE';
  @IsInt() @Min(0) expectedVersion!: number;
}

export class FactoryPackageMeasurementDto {
  @IsInt() @Min(1) @Max(2147483647) grossGrams!: number;
  @IsInt() @Min(1) @Max(2147483647) lengthMm!: number;
  @IsInt() @Min(1) @Max(2147483647) widthMm!: number;
  @IsInt() @Min(1) @Max(2147483647) heightMm!: number;
}

export class FactoryPackEvidenceDto {
  @IsInt() @Min(1) @Max(2147483647) units!: number;
  @ValidateIf((_object, value) => value !== null) @IsDefined() @ValidateNested() @Type(() => FactoryPackageMeasurementDto)
  measurement!: FactoryPackageMeasurementDto | null;
}

export class FactoryCartonEvidenceDto extends FactoryPackEvidenceDto {
  @ValidateIf((_object, value) => value !== null) @IsDefined() @IsBoolean()
  containsFactoryPacks!: boolean | null;
}

export class SkuPackingHandlingDto {
  @IsIn(['FIXED', 'UPRIGHT_90', 'ALL_ORTHOGONAL']) orientation!: SkuPackingOrientation;
  @IsIn(['SINGLE_LAYER_ONLY', 'STACKING_ALLOWED']) stacking!: SkuPackingStacking;
  @IsIn(['DEDICATED', 'SAME_GROUP']) mixing!: SkuPackingMixing;
  @ValidateIf((_object, value) => value !== null) @IsDefined() @IsString() @Matches(/^[A-Za-z0-9._:-]{1,128}$/u)
  compatibilityGroup!: string | null;
}

export class VariantPackingUpdateDto {
  @ValidateIf((_object, value) => value !== null) @IsDefined() @ValidateNested() @Type(() => FactoryPackEvidenceDto)
  factoryPack!: FactoryPackEvidenceDto | null;
  @ValidateIf((_object, value) => value !== null) @IsDefined() @ValidateNested() @Type(() => FactoryCartonEvidenceDto)
  carton!: FactoryCartonEvidenceDto | null;
  @ValidateIf((_object, value) => value !== null) @IsDefined() @ValidateNested() @Type(() => SkuPackingHandlingDto)
  handling!: SkuPackingHandlingDto | null;
  @IsBoolean() verify!: boolean;
}

export class ProductVariantUpdateDto {
  @IsOptional() @IsString() sku?: string;
  @IsOptional() @IsString() barcode?: string | null;
  @IsOptional() @IsString() @MaxLength(150) title?: string | null;
  @IsOptional() @IsInt() @Min(0) weightGrams?: number | null;
  @IsOptional() @IsInt() @Min(0) lengthCm?: number | null;
  @IsOptional() @IsInt() @Min(0) widthCm?: number | null;
  @IsOptional() @IsInt() @Min(0) heightCm?: number | null;
  @IsOptional() @IsInt() @Min(1) @Max(2147483647) lengthMm?: number | null;
  @IsOptional() @IsInt() @Min(1) @Max(2147483647) widthMm?: number | null;
  @IsOptional() @IsInt() @Min(1) @Max(2147483647) heightMm?: number | null;
  @IsOptional() @IsIn(['STANDARD', 'HEAVY', 'LONG', 'BULKY', 'FRAGILE', 'RESTRICTED', 'FREIGHT_ONLY']) shippingClass?: ShippingClass | null;
  @IsOptional() @ValidateNested() @Type(() => VariantPackingUpdateDto) packing?: VariantPackingUpdateDto;
  @IsOptional() @IsBoolean() verifyLogistics?: boolean;
  @IsInt() @Min(0) expectedVersion!: number;
}

export class VariantAttributeValueDto {
  @ApiProperty({ type: String, maxLength: 40, pattern: ATTRIBUTE_CODE.source })
  @IsString() @Matches(ATTRIBUTE_CODE) @MaxLength(40) attributeCode!: string;
  @ApiProperty({ type: String, maxLength: 40, pattern: ATTRIBUTE_CODE.source })
  @IsString() @Matches(ATTRIBUTE_CODE) @MaxLength(40) optionCode!: string;
}

export class ProductVariantAttributesUpdateDto {
  @ApiProperty({ type: Number, minimum: 0 })
  @IsInt() @Min(0) expectedVersion!: number;
  @ApiProperty({ type: [VariantAttributeValueDto], maxItems: 100 })
  @IsArray() @ArrayMaxSize(100) @ValidateNested({ each: true }) @Type(() => VariantAttributeValueDto) values!: VariantAttributeValueDto[];
}

export class ProductVariantStatusDto {
  @IsEnum(['ACTIVE', 'INACTIVE', 'ARCHIVED']) status!: 'ACTIVE' | 'INACTIVE' | 'ARCHIVED';
  @IsInt() @Min(0) expectedVersion!: number;
}

export class VariantPriceUpdateDto {
  @ApiPropertyOptional({ type: MoneyDto, nullable: true, description: 'Null marks purchase cost as unknown; omission preserves the current value.' })
  @IsOptional() @ValidateNested() @Type(() => MoneyDto) costPrice?: MoneyDto | null;
  @IsDefined() @ValidateNested() @Type(() => MoneyDto) salePrice!: MoneyDto;
  @IsOptional() @IsString() @MaxLength(500) reason?: string;
  @IsOptional() @IsDateString() effectiveAt?: string;
  @IsInt() @Min(0) expectedVersion!: number;
}
