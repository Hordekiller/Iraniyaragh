package com.agon.app.data.remote

import kotlinx.serialization.Serializable
import retrofit2.http.*

internal interface CustomerFeaturesApi {
    @PATCH("customers/me")
    suspend fun rename(@Header("Authorization") auth: String, @Header("Idempotency-Key") key: String,
        @Body change: NameChange): Envelope<CustomerAccountData>
    @PUT("customers/me/addresses")
    suspend fun addresses(@Header("Authorization") auth: String, @Header("Idempotency-Key") key: String,
        @Body change: AddressBook): Envelope<CustomerAccountData>
    @GET("wishlist")
    suspend fun wishlist(@Header("Authorization") auth: String): Envelope<WishList>
    @PUT("wishlist")
    suspend fun setWish(@Header("Authorization") auth: String, @Header("Idempotency-Key") key: String,
        @Body change: ChangeWish): Envelope<WishList>
    @GET("notifications/me")
    suspend fun inbox(@Header("Authorization") auth: String, @Query("cursor") cursor: String?): Envelope<InboxPage>
    @GET("notifications/me/unread-count")
    suspend fun count(@Header("Authorization") auth: String): Envelope<Unread>
    @POST("notifications/me/{id}/read")
    suspend fun read(@Header("Authorization") auth: String, @Path("id") id: String): Envelope<Notice>
    @POST("notifications/me/read-all")
    suspend fun readAll(@Header("Authorization") auth: String): Envelope<Unread>
    @GET("reviews/products/{slug}?sort=newest")
    suspend fun reviews(@Path("slug") slug: String, @Query("page") page: Int): Envelope<ReviewPage>
    @GET("reviews/products/{slug}/me")
    suspend fun own(@Header("Authorization") auth: String, @Path("slug") slug: String): Envelope<ReviewAccess>
    @POST("reviews/products/{slug}")
    suspend fun post(@Header("Authorization") auth: String, @Header("Idempotency-Key") key: String,
        @Path("slug") slug: String, @Body review: ReviewWrite): Envelope<OwnResult>
    @PUT("reviews/mine/{id}")
    suspend fun edit(@Header("Authorization") auth: String, @Header("Idempotency-Key") key: String,
        @Path("id") id: String, @Body review: ReviewWrite): Envelope<OwnResult>
}

@Serializable internal data class NameChange(val expectedVersion: Int, val firstName: String, val lastName: String) {
    init { require(expectedVersion >= 0 && firstName.isNotBlank() && lastName.isNotBlank() && firstName.length <= 100 && lastName.length <= 100) }
}
@Serializable internal data class SavedAddressInput(val label: String, val receiverName: String, val mobile: String,
    val provinceCode: String, val city: String, val addressLine: String, val postalCode: String?, val isDefault: Boolean)
@Serializable internal data class AddressBook(val expectedVersion: Int, val addresses: List<SavedAddressInput>) {
    init {
        require(expectedVersion >= 0 && addresses.size in 1..20 && addresses.count { it.isDefault } == 1)
        require(addresses.all { it.label.isNotBlank() && it.label.length <= 60 && it.receiverName.length in 1..120 &&
            it.addressLine.isNotBlank() && it.addressLine.length <= 400 && it.provinceCode.length in 1..32 &&
            it.city.length in 1..100 && it.mobile.isNotBlank() && (it.postalCode?.length ?: 0) <= 20 })
    }
}

// API replaces the whole list; preserve every untouched entry and never send staff fields or IDs.
internal fun CustomerAccountDto.replaceAddress(id: String?, value: SavedAddressInput): AddressBook {
    require(addresses.distinctBy { it.id }.size == addresses.size)
    val index = if (id == null) addresses.size else addresses.indexOfFirst { it.id == id }.also { require(it >= 0) }
    val makeDefault = value.isDefault || addresses.isEmpty() || addresses.getOrNull(index)?.isDefault == true
    val entries = addresses.map { old ->
        SavedAddressInput(old.label, old.receiverName, old.mobile, old.provinceCode, old.city, old.addressLine,
            old.postalCode, !makeDefault && old.isDefault)
    }.toMutableList()
    val next = value.copy(isDefault = makeDefault)
    if (id == null) entries.add(next) else entries[index] = next
    return AddressBook(version, entries)
}

@Serializable internal data class WishItem(val id: String, val slug: String)
@Serializable internal data class WishList(val items: List<WishItem>)
@Serializable internal data class ChangeWish(val slug: String, val enabled: Boolean) {
    init { require(Regex("[\\p{L}\\p{N}-]{1,250}").matches(slug)) }
}
@Serializable internal data class Notice(val id: String, val kind: String, val title: String, val body: String,
    val href: String? = null, val read: Boolean, val createdAt: String)
@Serializable internal data class InboxPage(val items: List<Notice>, val unreadCount: Int, val nextCursor: String? = null)
@Serializable internal data class Unread(val unreadCount: Int)

// Never pass an arbitrary URL or raw server navigation string to the router.
internal fun Notice.internalRoute(): String? = when (href) {
    "/cart" -> "cart"
    "/account/projects", "/projects" -> "projects"
    "/account/trade" -> "trade"
    "/account/invoices" -> "credit_invoices"
    "/account/custom-door-orders" -> "custom_door_orders"
    "/account", "/profile" -> "account"
    "/wishlist" -> "wishlist"
    "/shop" -> "shop"
    else -> href?.removePrefix("/orders/")?.takeIf { href.startsWith("/orders/") && customerResourceId.matches(it) }
        ?.let { "order_detail/$it" }
}

internal val customerResourceId = Regex("[A-Za-z0-9_-]{1,64}")
internal val reviewSlug = Regex("[\\p{L}\\p{N}_-]{1,250}")
@Serializable internal data class PublicComment(val id: String, val rating: Double, val title: String? = null,
    val body: String, val authorName: String, val verifiedPurchase: Boolean, val publishedAt: String,
    val staffReply: String? = null)
@Serializable internal data class ReviewStats(val count: Int, val average: Double? = null, val counts: List<Int>)
@Serializable internal data class ReviewMeta(val page: Int, val pages: Int, val total: Int, val perPage: Int)
@Serializable internal data class ReviewPage(val summary: ReviewStats, val items: List<PublicComment>, val meta: ReviewMeta)
@Serializable internal data class Mine(val id: String, val rating: Double, val title: String? = null, val body: String,
    val status: String, val version: Int, val moderationNote: String? = null)
@Serializable internal data class OwnResult(val review: Mine)
@Serializable internal data class ReviewAccess(val canReview: Boolean, val reason: String, val review: Mine? = null) {
    val writable: Boolean get() = if (review == null) canReview && reason == "ELIGIBLE"
        else !canReview && reason == "ALREADY_REVIEWED" && customerResourceId.matches(review.id) && review.version >= 1 &&
            review.status in setOf("PENDING", "APPROVED", "REJECTED")
}
@Serializable internal data class ReviewWrite(val rating: Double, val title: String?, val body: String, val expectedVersion: Int?) {
    init {
        require(rating in 1.0..5.0 && rating * 10 == (rating * 10).toInt().toDouble())
        require(body.trim().length in 10..2000 && (title?.length ?: 0) <= 100)
        require(expectedVersion == null || expectedVersion >= 1)
    }
}
