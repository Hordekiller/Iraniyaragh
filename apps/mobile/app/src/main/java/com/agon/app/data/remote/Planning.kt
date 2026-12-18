package com.agon.app.data.remote

import com.agon.app.data.toAsciiDigits
import kotlinx.serialization.Serializable
import retrofit2.http.*

internal interface PlanningApi {
    @GET("customers/me/credit") suspend fun credit(@Header("Authorization") auth: String,
        @Query("offset") offset: Int, @Query("limit") limit: Int): Envelope<CreditPage>
    @GET("customers/me/credit/orders/{id}/returns") suspend fun returns(@Header("Authorization") auth: String,
        @Path("id") id: String): Envelope<CreditReturns>
    @GET("customers/me/projects") suspend fun projects(@Header("Authorization") auth: String): Envelope<Projects>
    @POST("customers/me/projects") suspend fun fromCart(@Header("Authorization") auth: String,
        @Header("Idempotency-Key") key: String, @Body input: SaveProject): Envelope<ProjectResult>
    @POST("customers/me/projects/named") suspend fun create(@Header("Authorization") auth: String,
        @Header("Idempotency-Key") key: String, @Body input: EditProject): Envelope<ProjectResult>
    @PUT("customers/me/projects/{id}") suspend fun update(@Header("Authorization") auth: String,
        @Header("Idempotency-Key") key: String, @Path("id") id: String, @Body input: EditProject): Envelope<ProjectResult>
    @POST("customers/me/projects/{id}/duplicate") suspend fun duplicate(@Header("Authorization") auth: String,
        @Header("Idempotency-Key") key: String, @Path("id") id: String, @Body input: CopyProject): Envelope<ProjectResult>
    @HTTP(method = "DELETE", path = "customers/me/projects/{id}", hasBody = true)
    suspend fun remove(@Header("Authorization") auth: String,
        @Header("Idempotency-Key") key: String, @Path("id") id: String, @Body input: ProjectVersion): Envelope<RemovedProject>
    @POST("customers/me/projects/{id}/cart") suspend fun addProject(@Header("Authorization") auth: String,
        @Header("Idempotency-Key") key: String, @Path("id") id: String, @Body input: ProjectVersion): Envelope<NativeCartData>
    @POST("cart/reorder/{id}") suspend fun reorder(@Header("Authorization") auth: String,
        @Header("Idempotency-Key") key: String, @Path("id") id: String): Envelope<NativeCartData>
    @GET("customers/me/trade") suspend fun trade(@Header("Authorization") auth: String): Envelope<TradeAccount>
    @PUT("customers/me/trade") suspend fun apply(@Header("Authorization") auth: String,
        @Header("Idempotency-Key") key: String, @Body input: TradeApplication): Envelope<TradeAccount>
    @POST("cart/trade-quick-order/preview") suspend fun preview(@Header("Authorization") auth: String,
        @Body input: QuickLines): Envelope<QuickPreview>
    @POST("cart/trade-quick-order") suspend fun quickCart(@Header("Authorization") auth: String,
        @Header("Idempotency-Key") key: String, @Body input: TradeCommit): Envelope<NativeCartData>
}

internal const val MAX_PROJECT_ENTRIES = 100
internal const val MAX_PROJECTS = 25
internal const val MAX_QUICK_TEXT = 16000
private fun projectTitle(title: String) = title == title.trim() && title.length in 1..100

@Serializable internal data class ProjectLine(val variantId: String, val quantity: Int, val sku: String, val title: String, val productSlug: String? = null)
@Serializable internal data class NamedProject(val id: String, val title: String, val version: Int, val updatedAt: String, val items: List<ProjectLine>) {
    fun checked(): NamedProject = apply {
        require(NATIVE_ORDER_ID.matches(id) && version > 0 && projectTitle(title))
        require(items.size <= MAX_PROJECT_ENTRIES && items.distinctBy { it.variantId }.size == items.size)
        items.forEach { CartLineInput(it.variantId, it.quantity) }
    }
}
@Serializable internal data class Projects(val projects: List<NamedProject>)
@Serializable internal data class ProjectResult(val project: NamedProject)
@Serializable internal data class RemovedProject(val id: String)
@Serializable internal data class ProjectVersion(val expectedVersion: Int) { init { require(expectedVersion > 0) } }
@Serializable internal data class SaveProject(val title: String, val cartVersion: Int) {
    init { require(projectTitle(title) && cartVersion >= 0) }
}
@Serializable internal data class CopyProject(val title: String, val expectedVersion: Int) {
    init { require(projectTitle(title) && expectedVersion > 0) }
}
@Serializable internal data class EditProject(val title: String, val items: List<CartLineInput>, val expectedVersion: Int?) {
    init {
        require(projectTitle(title) && (expectedVersion == null || expectedVersion > 0))
        require(items.size <= MAX_PROJECT_ENTRIES && items.distinctBy { it.variantId }.size == items.size)
    }
}

@Serializable internal data class Trade(val businessName: String, val status: String, val version: Int,
    val submittedAt: String, val reviewedAt: String? = null)
@Serializable internal data class TradeAccount(val trade: Trade?)
@Serializable internal data class TradeApplication(val businessName: String, val expectedVersion: Int) {
    init { require(businessName == businessName.trim() && businessName.length in 1..120 && expectedVersion >= 0) }
}
@Serializable internal data class QuickLine(val sku: String, val quantity: Int) {
    init { require(sku.isNotBlank() && sku.length <= 120 && quantity in 1..NATIVE_LINE_LIMIT) }
}
@Serializable internal data class QuickLines(val lines: List<QuickLine>) {
    init { require(lines.size in 1..MAX_PROJECT_ENTRIES && lines.distinctBy { it.sku.canonicalSku() }.size == lines.size) }
}
@Serializable internal data class QuickResult(val sku: String, val quantity: Int, val status: String, val available: Int?,
    val unitPrice: MoneyDto?, val projectedLineTotal: MoneyDto?)
@Serializable internal data class QuickPreview(val lines: List<QuickResult>, val previewKey: String?,
    val itemSubtotal: MoneyDto?, val cartPayable: MoneyDto?) {
    fun matching(request: QuickLines): Boolean =
        lines.map { it.sku.canonicalSku() to it.quantity }.toSet() ==
            request.lines.map { it.sku.canonicalSku() to it.quantity }.toSet() &&
        lines.size == request.lines.size &&
        lines.all { it.status in setOf("READY","SKU_UNAVAILABLE","INSUFFICIENT_STOCK","CART_QUANTITY_LIMIT") &&
            (it.available == null || it.available >= 0) }
    fun canCommit(request: QuickLines): Boolean = matching(request) && !previewKey.isNullOrBlank() &&
        previewKey.length <= 2048 && cartPayable?.nonnegativeRial() != null &&
        lines.all { it.status == "READY" && it.available != null && it.available >= it.quantity &&
            it.unitPrice?.nonnegativeRial() != null && it.projectedLineTotal?.nonnegativeRial() != null }
}
@Serializable internal data class TradeCommit(val lines: List<QuickLine>, val previewKey: String)

@Serializable internal data class CreditAccountSummary(val customerId: String, val status: String,
    val creditLimit: MoneyDto, val termsDays: Int, val outstanding: MoneyDto, val availableCredit: MoneyDto,
    val overdue: MoneyDto, val overLimit: Boolean)
@Serializable internal data class CreditDoc(val id: String, val kind: String, val orderId: String?,
    val originalAmount: MoneyDto, val effectivePrincipal: MoneyDto, val outstanding: MoneyDto,
    val status: String, val issuedAt: String, val dueAt: String)
@Serializable internal data class CreditPage(val account: CreditAccountSummary?, val documents: List<CreditDoc>,
    val total: Int, val offset: Int, val limit: Int) {
    fun matches(owner: String, start: Int, pageSize: Int): Boolean =
        offset == start && limit == pageSize && total >= 0 && documents.size <= limit &&
        (account == null && documents.isEmpty() || account?.customerId == owner &&
            account.status in setOf("ACTIVE","SUSPENDED") &&
            listOf(account.creditLimit,account.outstanding,account.availableCredit,account.overdue).all { it.nonnegativeRial()!=null }) &&
        documents.distinctBy { it.id }.size == documents.size && documents.all {
            NATIVE_ORDER_ID.matches(it.id) && (it.orderId==null || NATIVE_ORDER_ID.matches(it.orderId)) &&
                listOf(it.originalAmount,it.effectivePrincipal,it.outstanding).all { m -> m.nonnegativeRial()!=null }
        }
}
@Serializable internal data class CreditReturn(val id: String, val orderId: String,
    val kind: String,val amount: MoneyDto,val debtCredit: MoneyDto,val refundDue: MoneyDto,
    val refunded: MoneyDto,val refundRemaining: MoneyDto,val createdAt: String)
@Serializable internal data class CreditReturns(val items: List<CreditReturn>)

internal fun String.canonicalSku(): String = java.text.Normalizer.normalize(this, java.text.Normalizer.Form.NFC)
    .trim().replace(Regex("[\\s\\p{Z}]+")," ").map { if (it in 'a'..'z') it.uppercaseChar() else it }.joinToString("")

internal fun parseQuickLines(raw: String): QuickLines? {
    if (raw.length > MAX_QUICK_TEXT) return null
    val matcher = Regex("(.+?)[ \\t,،]+([0-9۰-۹٠-٩]+)")
    val requested = raw.lineSequence().map(String::trim).filter(String::isNotBlank).take(MAX_PROJECT_ENTRIES + 1).toList().map { line ->
        val (sku, digits) = matcher.matchEntire(line)?.destructured ?: return null
        val qty = digits.toAsciiDigits().toIntOrNull()?.takeIf { it in 1..NATIVE_LINE_LIMIT } ?: return null
        if (sku.isBlank() || sku.trim().length > 120 || sku.any(Char::isISOControl)) return null
        QuickLine(sku.trim(),qty)
    }
    return runCatching { QuickLines(requested) }.getOrNull()
}
