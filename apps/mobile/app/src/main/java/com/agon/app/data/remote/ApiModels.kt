package com.agon.app.data.remote

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable

@Serializable
data class Envelope<T>(
    val data: T,
)

@Serializable
data class ItemListData<T>(
    val items: List<T> = emptyList(),
    val meta: PageMetaDto? = null,
)

@Serializable
data class MoneyDto(
    val amount: String? = null,
    val currency: String? = null,
)

@Serializable
data class MediaSourceDto(
    val url: String? = null,
    val width: Int = 0,
    val height: Int = 0,
    val type: String? = null,
)

@Serializable
data class MediaDto(
    val id: String = "",
    val kind: String? = null,
    val position: Int = 0,
    val role: String? = null,
    val alt: String? = null,
    val caption: String? = null,
    val width: Int = 0,
    val height: Int = 0,
    val sources: List<MediaSourceDto> = emptyList(),
)

@Serializable
data class CategoryDto(
    val id: String = "",
    val name: String = "",
    val slug: String = "",
    val parentId: String? = null,
    val productCount: Int = 0,
    val seoTitle: String? = null,
    val seoDescription: String? = null,
    val seoIntro: String? = null,
    val image: MediaDto? = null,
    val children: List<CategoryDto> = emptyList(),
)

@Serializable
data class BrandDto(
    val id: String = "",
    val name: String = "",
    val slug: String = "",
    val logo: MediaDto? = null,
)

@Serializable
data class ProductListItemDto(
    val id: String = "",
    val name: String = "",
    val slug: String = "",
    val status: String? = null,
    val brandId: String? = null,
    val categoryId: String? = null,
    val createdAt: String? = null,
    val updatedAt: String? = null,
    val primaryMedia: MediaDto? = null,
    val stockStatus: String? = null,
    val previousPrice: MoneyDto? = null,
    val startingPrice: MoneyDto? = null,
)

@Serializable
data class AttributeValueDto(
    val attributeName: String? = null,
    val attributeNameFa: String? = null,
    val optionLabel: String? = null,
    val optionLabelFa: String? = null,
    val optionCode: String? = null,
    val isVariantAxis: Boolean = false,
)

@Serializable
data class VariantDto(
    val id: String = "",
    val sku: String? = null,
    val title: String? = null,
    val salePrice: MoneyDto? = null,
    val price: MoneyDto? = null,
    val isActive: Boolean = true,
    val attributeValues: List<AttributeValueDto> = emptyList(),
    val attributes: List<AttributeValueDto> = emptyList(),
    val previousPrice: MoneyDto? = null,
)

@Serializable
data class ProductRefDto(
    val id: String = "",
    val name: String = "",
    val slug: String = "",
)

@Serializable
data class ProductDetailDto(
    val id: String = "",
    val name: String = "",
    val slug: String = "",
    val status: String? = null,
    val brandId: String? = null,
    val categoryId: String? = null,
    val createdAt: String? = null,
    val updatedAt: String? = null,
    val primaryMedia: MediaDto? = null,
    val stockStatus: String? = null,
    val previousPrice: MoneyDto? = null,
    val startingPrice: MoneyDto? = null,
    val description: String? = null,
    val brand: ProductRefDto? = null,
    val category: ProductRefDto? = null,
    val variants: List<VariantDto> = emptyList(),
    val media: List<MediaDto> = emptyList(),
)

@Serializable
data class ProductDetailData(
    val product: ProductDetailDto,
)

@Serializable
data class PageMetaDto(
    val page: Int = 1,
    val perPage: Int = 20,
    val total: Int = 0,
    val pages: Int = 1,
)

@Serializable
data class ProductListData(
    val items: List<ProductListItemDto> = emptyList(),
    val meta: PageMetaDto? = null,
)

@Serializable
data class SearchData(
    val items: List<ProductListItemDto> = emptyList(),
    val meta: PageMetaDto? = null,
    @SerialName("correctedQuery") val correctedQuery: String? = null,
    val degraded: Boolean = false,
)

@Serializable
data class AvailabilityItemDto(
    @SerialName("variantId") val variantId: String = "",
    val status: String = "",
)

@Serializable
data class AvailabilityData(
    val items: List<AvailabilityItemDto> = emptyList(),
)

@Serializable
data class AvailabilityResponse(
    val data: AvailabilityData? = null,
    val items: List<AvailabilityItemDto> = emptyList(),
)
