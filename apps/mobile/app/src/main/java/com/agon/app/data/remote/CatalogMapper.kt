package com.agon.app.data.remote

import android.text.Html
import com.agon.app.data.Brand
import com.agon.app.data.Category
import com.agon.app.data.Product
import com.agon.app.data.ProductVariant
import com.agon.app.data.verifiedDiscountPercent
import com.agon.app.data.StockStatus
import com.agon.app.data.TechnicalSpec
import com.agon.app.data.unavailableProductVariant
import java.util.Locale
import kotlin.math.abs

internal fun MoneyDto?.toToman(): Long? {
    if (this?.currency != "IRR") return null
    val raw = amount?.toLongOrNull() ?: return null
    return if (raw >= 0 && raw % 10L == 0L) raw / 10L else null
}

internal fun String?.toStockStatus(): StockStatus = when (this) {
    "IN_STOCK" -> StockStatus.IN_STOCK
    "LOW_STOCK" -> StockStatus.LOW_STOCK
    "OUT_OF_STOCK" -> StockStatus.OUT_OF_STOCK
    else -> StockStatus.UNKNOWN
}

internal fun MediaDto?.bestUrl(targetWidth: Int = 768): String? {
    val sources = this?.sources.orEmpty().filter { !it.url.isNullOrBlank() }
    if (sources.isEmpty()) return null
    val sized = sources.filter { it.width > 0 }
    return (sized.minByOrNull { abs(it.width - targetWidth) } ?: sources.first()).url
}

internal fun flattenPublicCategories(categories: List<CategoryDto>): List<CategoryDto> {
    val seen = HashSet<String>()
    val flattened = mutableListOf<CategoryDto>()
    val nodes = ArrayDeque(categories)
    while (nodes.isNotEmpty()) {
        val node = nodes.removeFirst()
        if (node.id.isNotBlank() && seen.add(node.id)) flattened += node
        for (child in node.children.asReversed()) nodes.addFirst(child)
    }
    return flattened
}

internal fun CategoryDto.toCategory(): Category {
    val children = children.map { it.toCategory() }
    return Category(
        id = id,
        nameFa = name,
        subtitleFa = seoDescription ?: seoIntro ?: "",
        imageRes = 0,
        subcategories = children.map { it.nameFa },
        productCount = productCount,
        imageUrl = image.bestUrl(480),
    )
}

internal fun BrandDto.toBrand(): Brand = Brand(
    id = id,
    nameFa = name,
    nameEn = name,
    originFa = "",
)

internal fun ProductListItemDto.toProduct(
    category: Category?,
    brand: Brand?,
): Product {
    val status = stockStatus.toStockStatus()
    val price = startingPrice.toToman() ?: 0L
    val previous = previousPrice.toToman()?.takeIf { price > 0L && it > price }
    val fallbackVariant = ProductVariant(
        id = "",
        labelFa = "مدل را در صفحهٔ کالا انتخاب کنید",
        colorNameFa = "",
        colorHex = 0xFF9CA3AF,
        sizeSpec = "",
        priceToman = price,
        previousPriceToman = previous,
        isAvailable = false,
        priceAvailable = startingPrice.toToman() != null,
        availabilityStatus = status,
    )
    val title = name.ifBlank { slug }
    return Product(
        id = id,
        slug = slug,
        sku = "",
        titleFa = title,
        brandId = brand?.id ?: brandId.orEmpty(),
        brandFa = brand?.nameFa ?: "",
        categoryId = category?.id ?: categoryId.orEmpty(),
        categoryFa = category?.nameFa ?: "",
        subcategoryFa = "",
        images = emptyList(),
        variants = listOf(fallbackVariant),
        rating = 0f,
        reviewCount = 0,
        shortSpecFa = listOfNotNull(
            brand?.nameFa?.takeIf { it.isNotBlank() },
            category?.nameFa?.takeIf { it.isNotBlank() },
        ).joinToString(" • "),
        descriptionFa = "",
        installationGuideFa = "",
        warrantyFa = null,
        technicalSpecs = emptyList(),
        attributes = listOfNotNull(
            brand?.nameFa?.takeIf { it.isNotBlank() },
            category?.nameFa?.takeIf { it.isNotBlank() },
        ),
        isFeatured = false,
        isNewArrival = false,
        isSpecialOffer = verifiedDiscountPercent(price, previous, startingPrice.toToman() != null) > 0,
        isCachedOffline = false,
        imageUrls = listOfNotNull(primaryMedia.bestUrl(480)),
        stockStatus = status,
        priceAvailable = startingPrice.toToman() != null,
        createdAt = createdAt,
    )
}

internal fun ProductDetailDto.toProduct(
    category: Category?,
    brand: Brand?,
    availability: Map<String, String>,
): Product {
    val fallbackStatus = stockStatus.toStockStatus()
    val availabilityKnown = availability.isNotEmpty()
    val mediaUrls = media
        .sortedBy { it.position }
        .mapNotNull { it.bestUrl(768) }
        .distinct()
        .ifEmpty { listOfNotNull(primaryMedia.bestUrl(768)) }
    val price = startingPrice.toToman()
    val previous = previousPrice.toToman()
    val categoryName = category?.nameFa ?: this.category?.name ?: ""
    val brandName = brand?.nameFa ?: this.brand?.name ?: ""

    val realVariants = variants.filter { it.isActive && it.id.isNotBlank() }
        .distinctBy { it.id }
        .map { variant -> variant.toVariant(availability) }
    val mappedVariants = realVariants.ifEmpty {
        listOf(unavailableProductVariant("مدل قابل خرید دریافت نشد"))
    }
    val status = when {
        realVariants.any { it.availabilityStatus == StockStatus.IN_STOCK } -> StockStatus.IN_STOCK
        realVariants.any { it.availabilityStatus == StockStatus.LOW_STOCK } -> StockStatus.LOW_STOCK
        realVariants.isNotEmpty() && realVariants.all { it.availabilityStatus == StockStatus.OUT_OF_STOCK } -> StockStatus.OUT_OF_STOCK
        !availabilityKnown -> fallbackStatus
        else -> StockStatus.UNKNOWN
    }

    val specs = mutableListOf<TechnicalSpec>()
    val seenSpecs = mutableSetOf<String>()
    variants.flatMap { it.attributeValues + it.attributes }.forEach { attr ->
        val key = (attr.attributeNameFa ?: attr.attributeName)?.trim().orEmpty()
        val value = (attr.optionLabelFa ?: attr.optionLabel)?.trim().orEmpty()
        if (key.isNotBlank() && value.isNotBlank() && attr.isVariantAxis && seenSpecs.add("$key:$value")) {
            specs += TechnicalSpec(key, value)
        }
    }

    val attributes = (mappedVariants.flatMap { variant ->
        listOf(variant.colorNameFa, variant.sizeSpec)
    } + listOf(brandName, categoryName))
        .map { it.trim() }
        .filter { it.isNotBlank() }
        .distinct()

    return Product(
        id = id,
        slug = slug,
        sku = variants.firstOrNull()?.sku.orEmpty(),
        titleFa = name.ifBlank { slug },
        brandId = brand?.id ?: brandId.orEmpty(),
        brandFa = brandName,
        categoryId = category?.id ?: categoryId.orEmpty(),
        categoryFa = categoryName,
        subcategoryFa = "",
        images = emptyList(),
        variants = mappedVariants,
        rating = 0f,
        reviewCount = 0,
        shortSpecFa = listOfNotNull(
            brandName.takeIf { it.isNotBlank() },
            categoryName.takeIf { it.isNotBlank() },
        ).joinToString(" • "),
        descriptionFa = htmlToPlainText(description),
        installationGuideFa = "",
        warrantyFa = null,
        technicalSpecs = specs,
        attributes = attributes,
        isFeatured = false,
        isNewArrival = false,
        isSpecialOffer = price != null && verifiedDiscountPercent(price, previous, true) > 0,
        isCachedOffline = false,
        relatedProductIds = emptyList(),
        imageUrls = mediaUrls,
        stockStatus = status,
        priceAvailable = realVariants.any { it.priceAvailable },
        createdAt = createdAt,
    )
}

private fun AttributeValueDto.displayAttributeName() =
    attributeNameFa?.trim()?.takeIf(String::isNotEmpty) ?: attributeName?.trim().orEmpty()

private fun AttributeValueDto.displayOptionLabel() =
    optionLabelFa?.trim()?.takeIf(String::isNotEmpty) ?: optionLabel?.trim().orEmpty()

private fun VariantDto.toVariant(availability: Map<String, String>): ProductVariant {
    val status = availability[id].toStockStatus()
    val variantAttributes = (attributeValues + attributes).distinct()
    val axes = variantAttributes.filter { it.isVariantAxis }
    val colorAxis = axes.firstOrNull { attr ->
        val name = attr.displayAttributeName().lowercase(Locale.ROOT)
        (name.contains("رنگ") || name.contains("color")) && attr.displayOptionLabel().isNotBlank()
    }
    val color = colorAxis?.displayOptionLabel().orEmpty()
    val labels = axes.map { it.displayOptionLabel() }.filter(String::isNotBlank).distinct()
    val technicalSpecs = variantAttributes.mapNotNull { attr ->
        val key = attr.displayAttributeName()
        val value = attr.displayOptionLabel()
        if (key.isBlank() || value.isBlank()) null else TechnicalSpec(key, value)
    }.distinct()
    val exactSku = sku?.trim()?.takeIf(String::isNotBlank)
    val label = title?.trim()?.takeIf(String::isNotBlank)
        ?: labels.joinToString(" • ").ifBlank { exactSku ?: "مدل بدون عنوان ثبت‌شده" }
    val exactPrice = (salePrice ?: price).toToman()
    val previous = previousPrice.toToman()?.takeIf { exactPrice != null && exactPrice > 0L && it > exactPrice }

    return ProductVariant(
        id = id,
        labelFa = label,
        colorNameFa = color,
        colorHex = 0xFF9CA3AF, // neutral decoration only; no public RGB field
        sizeSpec = labels.filterNot { it == color }.joinToString(" • "),
        priceToman = exactPrice ?: 0L,
        previousPriceToman = previous,
        priceAvailable = exactPrice != null,
        isAvailable = status.isSellable,
        availabilityStatus = status,
        sku = exactSku,
        technicalSpecs = technicalSpecs,
    )
}

internal fun htmlToPlainText(html: String?): String {
    if (html.isNullOrBlank()) return ""
    val text = Html.fromHtml(html, Html.FROM_HTML_MODE_LEGACY).toString()
    return text
        .replace('\u00A0', ' ')
        .replace(Regex("[ \\t]+"), " ")
        .replace(Regex("\\n\\s*\\n\\s*\\n+"), "\n\n")
        .trim()
}
