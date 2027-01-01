package com.agon.app.data

import androidx.annotation.DrawableRes

enum class ThemeMode(val labelFa: String) {
    SYSTEM("هماهنگ با سیستم"),
    LIGHT("روشن"),
    DARK("تیره"),
}

enum class NetworkStatus(val labelFa: String) {
    ONLINE("متصل به سرور"),
    WEAK("اتصال ضعیف اینترنت"),
    OFFLINE("حالت آفلاین (نمایش حافظه کش)"),
    SERVER_ERROR("خطای موقت سرور"),
}

enum class SortOption(val labelFa: String) {
    BEST_SELLING("پرفروش‌ترین"),
    CHEAPEST("ارزان‌ترین"),
    MOST_EXPENSIVE("گران‌ترین"),
    NEWEST("جدیدترین"),
    HIGHEST_DISCOUNT("بیشترین تخفیف"),
}

enum class StockStatus(val labelFa: String) {
    IN_STOCK("موجود"),
    LOW_STOCK("موجود"),
    OUT_OF_STOCK("ناموجود"),
    UNKNOWN("نامشخص"),
    ;

    val isSellable: Boolean get() = this == IN_STOCK || this == LOW_STOCK
}

data class Category(
    val id: String,
    val nameFa: String,
    val subtitleFa: String,
    @DrawableRes val imageRes: Int,
    val subcategories: List<String>,
    val productCount: Int,
    val imageUrl: String? = null,
    val slug: String = "",
)

data class Brand(
    val id: String,
    val nameFa: String,
    val nameEn: String,
    val originFa: String,
)

data class ProductVariant(
    val id: String,
    val labelFa: String,
    val colorNameFa: String,
    val colorHex: Long,
    val sizeSpec: String,
    val priceToman: Long,
    val previousPriceToman: Long? = null,
    val stockQty: Int? = null,
    val isAvailable: Boolean = (stockQty ?: 0) > 0,
    val priceAvailable: Boolean = true,
    val availabilityStatus: StockStatus = if (isAvailable) StockStatus.IN_STOCK else StockStatus.UNKNOWN,
    val sku: String? = null,
    val technicalSpecs: List<TechnicalSpec> = emptyList(),
) {
    val canAddToCart: Boolean get() = id.isNotBlank() && isAvailable && priceAvailable
    val discountPercent: Int get() = verifiedDiscountPercent(priceToman, previousPriceToman, priceAvailable)
}

/** Conservative whole-percent discount; never overflow or imply a free item. */
internal fun verifiedDiscountPercent(priceToman: Long, previousPriceToman: Long?, priceAvailable: Boolean): Int {
    val previous = previousPriceToman ?: return 0
    if (!priceAvailable || priceToman <= 0L || previous <= priceToman) return 0
    return java.math.BigInteger.valueOf(previous - priceToman)
        .multiply(java.math.BigInteger.valueOf(100))
        .divide(java.math.BigInteger.valueOf(previous)).toInt()
}

data class TechnicalSpec(
    val keyFa: String,
    val valueFa: String,
)

data class Product(
    val id: String,
    val sku: String,
    val titleFa: String,
    val brandId: String,
    val brandFa: String,
    val categoryId: String,
    val categoryFa: String,
    val subcategoryFa: String,
    @DrawableRes val images: List<Int>,
    val variants: List<ProductVariant>,
    val rating: Float,
    val reviewCount: Int,
    val shortSpecFa: String,
    val descriptionFa: String,
    val installationGuideFa: String,
    val warrantyFa: String?,
    val technicalSpecs: List<TechnicalSpec>,
    val attributes: List<String>,
    val isFeatured: Boolean = false,
    val isNewArrival: Boolean = false,
    val isSpecialOffer: Boolean = false,
    val isCachedOffline: Boolean = true,
    val relatedProductIds: List<String> = emptyList(),
    val imageUrls: List<String> = emptyList(),
    val stockStatus: StockStatus = StockStatus.UNKNOWN,
    val priceAvailable: Boolean = true,
    val createdAt: String? = null,
    val slug: String = "",
) {
    val defaultVariant: ProductVariant
        get() = variants.firstOrNull { it.canAddToCart } ?: variants.firstOrNull { it.isAvailable }
            ?: variants.firstOrNull() ?: unavailableProductVariant("مدل قابل خرید دریافت نشد")
    val minPrice: Long get() = variants.filter { it.priceAvailable }.minOfOrNull { it.priceToman } ?: 0L
    val hasDiscount: Boolean get() = discountPercent > 0
    val discountPercent: Int get() = defaultVariant.discountPercent
    val isAvailableOnline: Boolean
        get() = if (stockStatus != StockStatus.UNKNOWN) {
            stockStatus.isSellable
        } else {
            variants.any { it.isAvailable }
        }
}

// This is the server input limit, never a claim about inventory.
const val MAX_CART_LINE_QUANTITY = 999_999

internal fun unavailableProductVariant(label: String) = ProductVariant(
    id = "", labelFa = label, colorNameFa = "", colorHex = 0xFF9CA3AF, sizeSpec = "",
    priceToman = 0L, priceAvailable = false, availabilityStatus = StockStatus.UNKNOWN,
)

fun Product.variantForSelection(savedId: String?): ProductVariant {
    if (savedId == null) return defaultVariant
    return variants.firstOrNull { it.id == savedId && it.id.isNotBlank() }
        ?: unavailableProductVariant("مدل انتخابی دیگر در دسترس نیست")
}

data class CartItem(
    val id: String,
    val product: Product,
    val variant: ProductVariant,
    val quantity: Int,
    val priceWarningFa: String? = null,
    val stockWarningFa: String? = null,
) {
    val lineTotalToman: Long get() = variant.priceToman * quantity
}

// Schematic geometry only; technical limits, options and prices come from the server.
enum class CustomDoorType(val titleFa: String) { FRAMELEX("فرملکس"), DECOFIX("دکوفیکس") }

enum class DoorOpeningDirection(val labelFa: String) {
    LEFT("لولای چپ"),
    RIGHT("لولای راست"),
    TOP_LIFT("جک بالابازشو"),
    FIXED("ثابت دکوراتیو"),
}

enum class OrderStatus(val labelFa: String) {
    PROCESSING("در حال آماده‌سازی در انبار"),
    SHIPPED("تحویل به باربری / پیک"),
    DELIVERED("تحویل داده شده"),
    CANCELLED("لغو شده"),
    PENDING_VERIFICATION("در انتظار پرداخت"),
    PAID("پرداخت تأیید شده"),
    DRAFT("پیش‌نویس"),
    CREDIT_APPROVED("خرید اعتباری تأیید شده"),
    RETURNED("مرجوع شده"),
    UNKNOWN("وضعیت دریافت نشد"),
}

data class OrderItemLine(
    val productId: String,
    val titleFa: String,
    val variantFa: String,
    val quantity: Int,
    val unitPriceToman: Long,
    @DrawableRes val imageRes: Int,
    val exactLinePriceFa: String? = null,
    val sku: String? = null,
)

data class Order(
    val id: String,
    val orderNumber: String,
    val dateFa: String,
    val status: OrderStatus,
    val items: List<OrderItemLine>,
    val subtotalToman: Long,
    val discountToman: Long,
    val shippingToman: Long,
    val creditUsedToman: Long,
    val totalPaidToman: Long,
    val paymentMethodFa: String,
    val trackingCode: String?,
    val addressSummaryFa: String,
    val shippingMethodFa: String,
    val timelineSteps: List<Pair<String, Boolean>>,
    val actualItemCount: Int = items.size,
    val exactTotalFa: String = formatToman(totalPaidToman),
    val exactSubtotalFa: String = formatToman(subtotalToman),
    val exactDiscountFa: String = formatToman(discountToman),
    val exactShippingFa: String = formatToman(shippingToman),
    val itemsTruncated: Boolean = false,
    val trackingPending: Boolean = false,
    val shipmentCarrier: String? = null,
    val shipmentDispatchedFa: String? = null,
    val orderState: String = "",
    val lastPaymentState: String? = null,
    val paymentAttemptCount: Int = 0,
    val payableRial: Long? = null,
)

data class Address(
    val id: String,
    val titleFa: String,
    val recipientNameFa: String,
    val mobile: String,
    val provinceFa: String,
    val cityFa: String,
    val fullAddressFa: String,
    val postalCode: String,
    val isDefault: Boolean = false,
    val provinceCode: String = "",
)

sealed interface ArticleBlock {
    data class Text(val value: String, val heading: Boolean = false) : ArticleBlock
    data class Image(val url: String) : ArticleBlock
}

data class Article(
    val id: String,
    val titleFa: String,
    val categoryFa: String,
    val readMinutes: Int,
    val dateFa: String,
    val summaryFa: String,
    val contentParagraphsFa: List<String>,
    @DrawableRes val imageRes: Int,
    val relatedProductIds: List<String>,
    val coverUrl: String? = null,
    val coverAlt: String? = null,
    val blocks: List<ArticleBlock> = emptyList(),
)

data class FaqItem(
    val id: String,
    val questionFa: String,
    val answerFa: String,
)

data class UserProfile(
    val isLoggedIn: Boolean = false,
    val fullNameFa: String = "کاربر مهمان",
    val mobile: String = "",
    val accountTypeFa: String = "مشتری عادی",
    val companyOrWorkshopFa: String = "",
    val nationalOrTaxId: String = "",
)
