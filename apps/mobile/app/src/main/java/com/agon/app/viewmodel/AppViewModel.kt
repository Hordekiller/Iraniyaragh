package com.agon.app.viewmodel

import android.app.Application
import android.os.SystemClock
import android.net.Uri
import android.util.Log
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import com.agon.app.R
import com.agon.app.data.*
import com.agon.app.data.remote.*
import java.io.IOException
import java.util.UUID
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.coroutines.Job
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.delay
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.launch
import retrofit2.HttpException

enum class CatalogLoadState { LOADING, READY, ERROR }

class AppViewModel(application: Application) : AndroidViewModel(application) {

    private val liveCatalog = LiveCatalogRepository()
    private val nativeAuth = NativeAuthRepository(NetworkModule.nativeAuthApi, AndroidNativeCredentialStore(application))

    var otpChallenge by mutableStateOf<OtpChallengeDto?>(null)
        private set
    var otpMobile by mutableStateOf("")
        private set
    var otpExpiresAtElapsed by mutableStateOf(0L)
        private set
    var otpResendAtElapsed by mutableStateOf(0L)
        private set
    var authBusy by mutableStateOf(false)
        private set
    var authErrorFa by mutableStateOf<String?>(null)
        private set


    // Theme & Network / UI State Controls
    private val appearance = application.getSharedPreferences("appearance", android.content.Context.MODE_PRIVATE)
    private val savedTheme = appearance.getString("theme", null)
    var themeMode by mutableStateOf(ThemeMode.entries.find { it.name == savedTheme } ?: ThemeMode.SYSTEM)
        private set
    var networkStatus by mutableStateOf(NetworkStatus.ONLINE)
        private set
    var isHomeRefreshing by mutableStateOf(false)
        private set
    var catalogLoadState by mutableStateOf(CatalogLoadState.LOADING)
        private set
    var catalogErrorFa by mutableStateOf<String?>(null)
        private set

    // Catalog
    var categories by mutableStateOf<List<Category>>(emptyList())
        private set
    var brands by mutableStateOf<List<Brand>>(emptyList())
        private set
    var allProducts by mutableStateOf<List<Product>>(emptyList())
        private set
    private val liveBlog = BlogRepository()
    var articles by mutableStateOf<List<Article>>(emptyList())
        private set
    var articlesLoading by mutableStateOf(false)
        private set
    var articlesErrorFa by mutableStateOf<String?>(null)
        private set
    var articlesHaveMore by mutableStateOf(false)
        private set
    var articleDetails by mutableStateOf<Article?>(null)
        private set
    var articleDetailErrorFa by mutableStateOf<String?>(null)
        private set
    private var articlePage = 0
    private var articleJob: Job? = null

    val faqs: List<FaqItem> = CatalogRepository.faqs

    private var catalogJob: Job? = null

    // Wishlist
    private var guestWishlist by mutableStateOf(emptySet<String>())
    val wishlistIds: Set<String> get() = if (userProfile.isLoggedIn) hub.bookmarks.orEmpty() else guestWishlist

    // Cart
    var cartItems by mutableStateOf<List<CartItem>>(emptyList())
        private set

    var cartHasPriceOrStockWarning by mutableStateOf(false)
        private set

    val cartBadgeCount: Int get() = if (userProfile.isLoggedIn) serverCart?.lines?.size ?: 0 else cartItems.size
    private val commerce = NetworkModule.nativeCheckoutApi
    private val checkoutJournal = CheckoutJournal(application)
    private var commerceOwner: String? = null
    private var commerceJob: Job? = null
    internal var redemptionOptions by mutableStateOf<QuotedRedemptions?>(null)
        private set
    internal var previewAddress by mutableStateOf<DeliveryAddress?>(null)
        private set
    var serverCart by mutableStateOf<NativeCart?>(null)
        private set
    var serverCartBusy by mutableStateOf(false)
        private set
    var serverCartErrorFa by mutableStateOf<String?>(null)
        private set
    var deliveryGeography by mutableStateOf<CheckoutGeography?>(null)
        private set
    var officialQuote by mutableStateOf<NativeCheckoutPreview?>(null)
        private set
    var pendingCheckout by mutableStateOf(false)
        private set
    var checkoutErrorFa by mutableStateOf<String?>(null)
        private set
    var launchingPayment by mutableStateOf(false)
        private set
    internal val browserReturn = PendingPaymentReturn()
    var requestedPaymentReturnOrder by mutableStateOf<String?>(null)
        private set

    fun receivePaymentReturn(orderId: String) {
        if (NATIVE_ORDER_ID.matches(orderId)) requestedPaymentReturnOrder = orderId
    }
    fun acknowledgePaymentReturn() { requestedPaymentReturnOrder = null }

    // Shop State
    var shopCategoryId by mutableStateOf<String?>(null)
    var shopSubcategory by mutableStateOf("همه")
    var shopSelectedBrandIds by mutableStateOf(setOf<String>())
    var shopOnlyInStock by mutableStateOf(false)
    internal var shopPriceSelection by mutableStateOf(ShopPriceSelection())
    internal var shopCatalogMaxPriceToman by mutableStateOf(0L)
        private set
    var shopSelectedAttributes by mutableStateOf(setOf<String>())
    var shopSortOption by mutableStateOf(SortOption.BEST_SELLING)
    var shopIsGridView by mutableStateOf(true)
    var shopPageLimit by mutableStateOf(8)
    var shopIsLoadingMore by mutableStateOf(false)
        private set

    // Search State
    var searchQuery by mutableStateOf("")
    var searchSortOption by mutableStateOf(SortOption.BEST_SELLING)
    var searchOnlyInStock by mutableStateOf(false)
    var searchResults by mutableStateOf<List<Product>>(emptyList())
        private set
    var searchLoading by mutableStateOf(false)
        private set
    var searchErrorFa by mutableStateOf<String?>(null)
        private set
    var searchCorrectedQuery by mutableStateOf<String?>(null)
        private set
    var recentSearches by mutableStateOf<List<String>>(emptyList())
        private set
    private var searchJob: Job? = null

    // Product detail
    var detailProduct by mutableStateOf<Product?>(null)
        private set
    var detailRelatedProducts by mutableStateOf<List<Product>>(emptyList())
        private set
    var productDetailLoading by mutableStateOf(false)
        private set
    var productDetailErrorFa by mutableStateOf<String?>(null)
        private set
    private var detailJob: Job? = null
    private var detailRequestId: String? = null

    internal val compare = CompareController(application, viewModelScope, liveCatalog, ::showMessage)
    internal val planner = PlanningController(application, viewModelScope, nativeAuth, { commerceOwner }, ::acceptPlannerCart, ::showMessage, { serverCartBusy || pendingCheckout })
    internal val hub = CustomerHub(viewModelScope, nativeAuth, ::applyCustomerAccount, ::showMessage)
    internal val feedback = FeedbackController(viewModelScope, nativeAuth, ::showMessage)
    internal val doors = DoorController(application, viewModelScope, nativeAuth, checkoutJournal,
        owner = { commerceOwner }, notify = ::showMessage)

    // Auth & Profile State
    var userProfile by mutableStateOf(UserProfile())
        private set
    var authExpiredPrompt by mutableStateOf(false)
    var canRetryRestore by mutableStateOf(false)
        private set

    // Customer orders, addresses and issued invoices
    var orders by mutableStateOf<List<Order>>(emptyList())
        private set
    private val purchases = NetworkModule.customerPurchaseApi
    private var purchaseGeneration = 0
    private var orderListJob: Job? = null
    private var orderDetailJob: Job? = null
    private var invoiceListJob: Job? = null
    private var invoicePdfJob: Job? = null
    private var readyInvoicePdf: ByteArray? = null
    private val invoicePdfKeys = mutableMapOf<String, String>()
    private val invoicePdfAccepted = mutableSetOf<String>()
    var invoicePdfBusy by mutableStateOf(false)
        private set
    private var nextOrderPage = 1
    private var nextInvoiceOffset = 0
    private var invoiceQueryGeneration = 0
    var activeInvoiceOrderId by mutableStateOf<String?>(null)
        private set
    var unfilteredInvoiceCount by mutableStateOf<Int?>(null)
        private set
    var orderListTotal by mutableStateOf<Int?>(null)
        private set
    var orderListLoading by mutableStateOf(false)
        private set
    var orderListErrorFa by mutableStateOf<String?>(null)
        private set
    var moreOrders by mutableStateOf(false)
        private set
    var orderDetail by mutableStateOf<Order?>(null)
        private set
    var orderDetailLoading by mutableStateOf(false)
        private set
    var orderDetailErrorFa by mutableStateOf<String?>(null)
        private set
    var publishedInvoices by mutableStateOf<List<InvoiceSummaryDto>>(emptyList())
        private set
    var invoiceListTotal by mutableStateOf<Int?>(null)
        private set
    var invoiceListLoading by mutableStateOf(false)
        private set
    var invoiceListErrorFa by mutableStateOf<String?>(null)
        private set
    var moreInvoices by mutableStateOf(false)
        private set

    var addresses by mutableStateOf<List<Address>>(emptyList())
        private set
    // Snackbar message helper
    var transientMessage by mutableStateOf<String?>(null)
        private set

    fun clearTransientMessage() {
        transientMessage = null
    }

    fun showMessage(msg: String) {
        transientMessage = msg
    }

    fun updateTheme(mode: ThemeMode) {
        themeMode = mode
        appearance.edit().putString("theme", mode.name).apply()
    }

    fun updateNetworkStatus(status: NetworkStatus) {
        networkStatus = status
    }

    internal var highlights by mutableStateOf(emptyList<HighlightGroup>())
        private set
    private var highlightJob: Job? = null
    private var lastHighlightRead: Long? = null

    internal fun loadHighlights(force: Boolean = false) {
        val now = SystemClock.elapsedRealtime()
        if (!force && lastHighlightRead?.let { now - it < 30_000 } == true) return
        lastHighlightRead = now
        highlightJob?.cancel()
        highlightJob = viewModelScope.launch {
            try {
                val groups = NetworkModule.highlights.read().data.visibleGroups()
                ensureActive()
                highlights = groups
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
                ensureActive()
                highlights = emptyList()
            }
        }
    }

    fun refreshHome() {
        loadHighlights(force = true)
        loadCatalog(forceRefresh = true)
        loadArticles(reset = true)
    }

    fun loadArticles(reset: Boolean = false) {
        if (articlesLoading || (!reset && articlePage > 0 && !articlesHaveMore)) return
        articlesLoading = true
        articlesErrorFa = null
        val page = if (reset) 1 else articlePage + 1
        viewModelScope.launch {
            try {
                val (items, hasMore) = liveBlog.list(page)
                articles = (if (reset) items else articles + items).distinctBy { it.id }
                articlePage = page
                articlesHaveMore = hasMore
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
                articlesErrorFa = "دریافت مقالات موفق نبود."
            } finally {
                articlesLoading = false
            }
        }
    }

    private var articleRequest: String? = null

    fun loadArticle(slug: String) {
        if (slug == articleRequest && articleDetails != null) return
        articleRequest = slug
        articleJob?.cancel()
        articleDetails = null
        articleDetailErrorFa = null
        articleJob = viewModelScope.launch {
            try {
                articleDetails = liveBlog.read(slug)
                if (articleDetails == null) articleDetailErrorFa = "مقاله پیدا نشد."
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
                articleDetailErrorFa = "دریافت متن مقاله موفق نبود."
            }
        }
    }

    fun retryCatalog() {
        loadCatalog(forceRefresh = true)
    }

    private fun loadCatalog(forceRefresh: Boolean = false) {
        if (catalogJob?.isActive == true && !forceRefresh) return
        catalogJob?.cancel()
        catalogJob = viewModelScope.launch {
            isHomeRefreshing = true
            if (allProducts.isEmpty()) catalogLoadState = CatalogLoadState.LOADING
            catalogErrorFa = null
            try {
                val snapshot = liveCatalog.loadCatalog()
                categories = snapshot.categories
                brands = snapshot.brands
                allProducts = snapshot.products
                // Refresh the available range, not the customer's chosen filter.
                if (!snapshot.productsFailed) shopCatalogMaxPriceToman = snapshot.maxPriceToman.coerceAtLeast(0L)
                if (snapshot.productsFailed && snapshot.products.isEmpty()) {
                    catalogLoadState = CatalogLoadState.ERROR
                    catalogErrorFa = "دریافت محصولات از سرور ناموفق بود. اتصال اینترنت را بررسی کنید."
                    networkStatus = NetworkStatus.SERVER_ERROR
                } else {
                    catalogLoadState = CatalogLoadState.READY
                    catalogErrorFa = null
                    networkStatus = NetworkStatus.ONLINE
                }
            } catch (error: Exception) {
                Log.e("AppViewModel", "loadCatalog failed", error)
                catalogLoadState = CatalogLoadState.ERROR
                catalogErrorFa = "دریافت کاتالوگ از سرور ناموفق بود. اتصال اینترنت را بررسی کنید."
                networkStatus = when (error) {
                    is IOException -> NetworkStatus.OFFLINE
                    else -> NetworkStatus.SERVER_ERROR
                }
            } finally {
                isHomeRefreshing = false
            }
        }
    }

    val recommendedProducts: List<Product>
        get() {
            val preferredIds = categories
                .filter { category ->
                    listOf("کمد", "لولا", "ریل", "دستگیره", "جک")
                        .any { category.nameFa.contains(it) }
                }
                .map { it.id }
                .toSet()
            val preferred = allProducts.filter { it.categoryId in preferredIds }
            return (preferred.ifEmpty { allProducts }).take(10)
        }

    // Wishlist
    fun toggleWishlist(productId: String) {
        if (userProfile.isLoggedIn) {
            if (hub.savingWish) return showMessage("در حال دریافت فهرست علاقه‌مندی‌ها")
            if (hub.bookmarks == null || hub.wishFailed) {
                hub.refreshWishlist()
                return showMessage("فهرست را تازه می‌کنیم؛ پس از دریافت دوباره انتخاب کنید.")
            }
            val product = detailProduct?.takeIf { it.id == productId } ?: allProducts.singleOrNull { it.id == productId }
            val target = product?.let { runCatching { ChangeWish(it.slug, productId !in wishlistIds) }.getOrNull() }
                ?: return showMessage("شناسه معتبر محصول دریافت نشد")
            hub.refreshWishlist(target)
            return
        }
        guestWishlist = if (productId in wishlistIds) {
            showMessage("از علاقه‌مندی‌ها حذف شد")
            wishlistIds - productId
        } else {
            showMessage("به لیست علاقه‌مندی‌ها اضافه شد")
            wishlistIds + productId
        }
    }

    // Cart Operations
    fun addToCart(product: Product, variant: ProductVariant = product.defaultVariant, qty: Int = 1) {
        if (!variant.canAddToCart || product.variants.none { it == variant }) {
            showMessage("خرید این مدل تا دریافت مشخصات، قیمت و موجودی امکان‌پذیر نیست")
            return
        }
        val safeQty = qty.coerceIn(1, MAX_CART_LINE_QUANTITY)
        if (userProfile.isLoggedIn) {
            addCustomerCartLine(variant.id, safeQty)
            return
        }
        val existing = cartItems.find { it.product.id == product.id && it.variant.id == variant.id }
        cartItems = if (existing != null) {
            val newQty = (existing.quantity + safeQty).coerceAtMost(MAX_CART_LINE_QUANTITY)
            cartItems.map {
                if (it.id == existing.id) it.copy(quantity = newQty) else it
            }
        } else {
            cartItems + CartItem(
                id = "ci_${product.id}_${variant.id}",
                product = product,
                variant = variant,
                quantity = safeQty,
            )
        }
        showMessage("«${product.titleFa}» به سبد خرید اضافه شد")
    }

    fun updateCartQuantity(itemId: String, newQty: Int) {
        if (newQty <= 0) {
            removeFromCart(itemId)
            return
        }
        cartItems = cartItems.map { item ->
            if (item.id == itemId) {
                item.copy(quantity = newQty.coerceAtMost(MAX_CART_LINE_QUANTITY), stockWarningFa = null)
            } else item
        }
    }

    fun removeFromCart(itemId: String) {
        cartItems = cartItems.filterNot { it.id == itemId }
    }

    fun acknowledgeCartWarnings() {
        cartHasPriceOrStockWarning = false
        cartItems = cartItems.map { it.copy(priceWarningFa = null, stockWarningFa = null) }
        showMessage("هشدارهای سبد بسته شد")
    }

    fun cartSubtotal(): Long = cartItems.sumOf { it.lineTotalToman }

    fun cartProductSavings(): Long = cartItems.sumOf { item ->
        val prev = item.variant.previousPriceToman ?: item.variant.priceToman
        ((prev - item.variant.priceToman).coerceAtLeast(0L)) * item.quantity
    }

    fun openCategoryInShop(categoryId: String?) {
        shopCategoryId = categoryId
        shopSubcategory = "همه"
        shopPageLimit = 10
    }

    fun clearAllShopFilters() {
        shopCategoryId = null
        shopSubcategory = "همه"
        shopSelectedBrandIds = emptySet()
        shopOnlyInStock = false
        shopPriceSelection = ShopPriceSelection()
        shopSelectedAttributes = emptySet()
    }

    fun activeShopFilterCount(): Int {
        var count = 0
        if (shopCategoryId != null) count++
        if (shopSubcategory != "همه") count++
        count += shopSelectedBrandIds.size
        if (shopOnlyInStock) count++
        if (shopPriceSelection.isActive) count++
        count += shopSelectedAttributes.size
        return count
    }

    fun filteredShopProducts(): List<Product> {
        val filtered = allProducts.filter { p ->
            val catOk = shopCategoryId == null || p.categoryId == shopCategoryId
            val subOk = shopSubcategory == "همه" || p.subcategoryFa == shopSubcategory
            val brandOk = shopSelectedBrandIds.isEmpty() || p.brandId in shopSelectedBrandIds
            val stockOk = !shopOnlyInStock || p.isAvailableOnline
            val priceOk = shopPriceSelection.matches(p.minPrice, p.priceAvailable)
            val attrOk = shopSelectedAttributes.isEmpty() || shopSelectedAttributes.all { attr ->
                p.attributes.any { it.contains(attr) }
            }
            catOk && subOk && brandOk && stockOk && priceOk && attrOk
        }
        return sortProducts(filtered, shopSortOption)
    }

    fun loadMoreShopProducts() {
        viewModelScope.launch {
            shopIsLoadingMore = true
            delay(500)
            shopPageLimit += 8
            shopIsLoadingMore = false
        }
    }

    private fun sortProducts(list: List<Product>, sort: SortOption): List<Product> {
        return when (sort) {
            SortOption.BEST_SELLING -> list.sortedByDescending { it.reviewCount }
            SortOption.CHEAPEST -> list.sortedBy { it.minPrice }
            SortOption.MOST_EXPENSIVE -> list.sortedByDescending { it.minPrice }
            SortOption.NEWEST -> list.sortedWith(
                compareByDescending<Product> { it.createdAt.orEmpty() }
                    .thenByDescending { it.isNewArrival },
            )
            SortOption.HIGHEST_DISCOUNT -> list.sortedByDescending { it.discountPercent }
        }
    }

    // Smart Search
    fun onSearchQueryChange(query: String) {
        searchQuery = query
        searchJob?.cancel()
        val clean = query.trim()
        if (clean.length < 2) {
            searchLoading = false
            searchResults = emptyList()
            searchErrorFa = null
            searchCorrectedQuery = null
            return
        }
        searchJob = viewModelScope.launch {
            delay(350)
            performSearch(clean)
        }
    }

    fun submitSearchQuery(q: String) {
        val clean = q.trim()
        searchQuery = clean
        searchJob?.cancel()
        if (clean.length >= 2) {
            recentSearches = (listOf(clean) + recentSearches.filterNot { it == clean }).take(6)
            searchJob = viewModelScope.launch { performSearch(clean) }
        } else {
            searchResults = emptyList()
            searchLoading = false
            searchErrorFa = null
            searchCorrectedQuery = null
        }
    }

    private suspend fun performSearch(query: String) {
        searchLoading = true
        searchErrorFa = null
        try {
            val snapshot = liveCatalog.search(query)
            searchResults = snapshot.products
            searchCorrectedQuery = snapshot.correctedQuery
            networkStatus = NetworkStatus.ONLINE
        } catch (error: Exception) {
            Log.e("AppViewModel", "search failed", error)
            searchResults = emptyList()
            searchCorrectedQuery = null
            searchErrorFa = "جستجو در سرور انجام نشد. دوباره تلاش کنید."
            networkStatus = when (error) {
                is IOException -> NetworkStatus.OFFLINE
                else -> NetworkStatus.SERVER_ERROR
            }
        } finally {
            searchLoading = false
        }
    }

    fun removeRecentSearch(q: String) {
        recentSearches = recentSearches.filterNot { it == q }
    }

    fun suggestedTypoCorrection(): String? {
        val corrected = searchCorrectedQuery ?: return null
        return corrected.takeIf { it.trim() != searchQuery.trim() }
    }

    val visibleSearchResults: List<Product>
        get() {
            val filtered = searchResults.filter { !searchOnlyInStock || it.isAvailableOnline }
            return sortProducts(filtered, searchSortOption)
        }

    // Product detail
    fun loadProductDetail(idOrSlug: String) {
        if (detailProduct?.id == idOrSlug && productDetailErrorFa == null) return
        detailRequestId = idOrSlug
        detailJob?.cancel()
        detailJob = viewModelScope.launch {
            productDetailLoading = true
            productDetailErrorFa = null
            detailProduct = null
            detailRelatedProducts = emptyList()
            try {
                val snapshot = liveCatalog.productDetail(idOrSlug)
                if (detailRequestId != idOrSlug) return@launch
                detailProduct = snapshot.product
                detailRelatedProducts = snapshot.relatedProducts
                networkStatus = NetworkStatus.ONLINE
            } catch (error: Exception) {
                if (detailRequestId != idOrSlug) return@launch
                Log.e("AppViewModel", "loadProductDetail failed", error)
                productDetailErrorFa = "جزئیات محصول از سرور دریافت نشد."
                networkStatus = when (error) {
                    is IOException -> NetworkStatus.OFFLINE
                    else -> NetworkStatus.SERVER_ERROR
                }
            } finally {
                if (detailRequestId == idOrSlug) productDetailLoading = false
            }
        }
    }

    // Auth Actions
    fun requestNativeOtp(input: String) {
        if (authBusy || SystemClock.elapsedRealtime() < otpResendAtElapsed) return
        val mobile = normalizeCustomerMobile(input)
        if (mobile == null) {
            authErrorFa = "شماره همراه معتبر ایران را وارد کنید."
            return
        }
        runAuthOperation {
            canRetryRestore = false
            val challenge = nativeAuth.requestOtp(mobile)
            val now = SystemClock.elapsedRealtime()
            otpMobile = mobile
            otpExpiresAtElapsed = now + challenge.expiresInSeconds * 1000L
            otpResendAtElapsed = now + challenge.resendAfterSeconds * 1000L
            otpChallenge = challenge
        }
    }

    fun confirmNativeOtp(code: String) {
        val challenge = otpChallenge ?: return
        if (authBusy || SystemClock.elapsedRealtime() >= otpExpiresAtElapsed || !Regex("[0-9]{6}").matches(code)) return
        // Bound chat jobs and customer-only state must not survive a new OTP
        // verification, even when the subsequent account read fails.
        if (userProfile.isLoggedIn || commerceOwner != null) {
            clearCustomerPurchases()
            userProfile = UserProfile()
            addresses = emptyList()
            orders = emptyList()
            cartItems = emptyList()
            guestTransferKeys.clear()
        } else {
            chat?.close()
            chat = null
        }
        runAuthOperation {
            val account = nativeAuth.verifyOtp(challenge.challengeId, code)
            applyCustomerAccount(account)
            otpChallenge = null
            authExpiredPrompt = false
        }
    }

    fun resetNativeOtpChallenge() {
        if (authBusy) return
        otpChallenge = null
        otpMobile = ""
        authErrorFa = null
    }

    private fun runAuthOperation(work: suspend () -> Unit) {
        if (authBusy) return
        authBusy = true
        authErrorFa = null
        viewModelScope.launch {
            try {
                work()
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (error: HttpException) {
                if (error.code() == 429) {
                    val seconds = error.response()?.headers()?.get("Retry-After")?.toLongOrNull()
                    if (seconds != null && seconds in 1..86_400) {
                        otpResendAtElapsed = maxOf(otpResendAtElapsed, SystemClock.elapsedRealtime() + seconds * 1000L)
                    }
                }
                authErrorFa = when (error.code()) {
                    400, 401, 422 -> "شماره یا کد را بررسی کنید؛ در صورت انقضا کد تازه بگیرید."
                    409 -> "تکمیل حساب نیاز به بررسی پشتیبانی دارد."
                    429 -> "تعداد درخواست‌ها زیاد است. بعد از مدتی دوباره تلاش کنید."
                    else -> "پاسخ سرور ورود دریافت نشد."
                }
            } catch (_: Exception) {
                authErrorFa = "نتیجهٔ درخواست مشخص نشد. اتصال اینترنت را بررسی کنید."
            } finally {
                authBusy = false
            }
        }
    }

    internal var chat by mutableStateOf<ChatController?>(null)
        private set

    private fun applyCustomerAccount(account: CustomerAccountDto) {
        val name = listOfNotNull(account.firstName, account.lastName).filter { it.isNotBlank() }.joinToString(" ")
        if (commerceOwner != account.id) feedback.clear()
        if (commerceOwner != account.id || chat == null) {
            chat?.close()
            chat = ChatController(viewModelScope, NetworkModule.support) {
                nativeAuth.authorizedHeaderForAccountOrNull(account.id)
            }
        }
        commerceOwner = account.id
        hub.bind(account)
        userProfile = UserProfile(isLoggedIn = true, fullNameFa = name.ifBlank { "حساب ایرانی یراق" },
            mobile = account.mobile, accountTypeFa = "")
        addresses = account.addresses.map {
            Address(it.id, it.label, it.receiverName, it.mobile, "", it.city, it.addressLine,
                it.postalCode.orEmpty(), it.isDefault, it.provinceCode)
        }
    }

    internal suspend fun estimateQuantity(variantId: String, quantity: Int): EstimatedLine? {
        val generation = purchaseGeneration
        val input = CartLineInput(variantId, quantity)
        val request = EstimateRequest(EstimateBasket(listOf(input)))
        val api = NetworkModule.estimateApi
        val response = if (userProfile.isLoggedIn) {
            val bearer = nativeAuth.authorizedHeaderOrNull() ?: error("signin")
            api.buyer(bearer, request)
        } else api.guest(request)
        return if (generation == purchaseGeneration) response.data.matched(input) else null
    }

    // One idempotency key per guest line, retained across timeouts and explicit retries.
    private val guestTransferKeys = mutableMapOf<String, String>()
    fun mergeGuestCart() = commerceAction { bearer ->
        check(!pendingCheckout)
        resetQuoteAfterGuestMerge()
        for (line in cartItems.toList()) {
            val request = CartLineInput(line.variant.id, line.quantity)
            val key = guestTransferKeys.getOrPut(line.id) { UUID.randomUUID().toString() }
            val cart = commerce.add(bearer, key, request).data.cart
            check(cart.lines.singleOrNull { it.variantId == request.variantId }?.quantity?.let { it >= request.quantity } == true)
            serverCart = cart
            removeFromCart(line.id)
            guestTransferKeys.remove(line.id)
        }
        serverCart = commerce.cart(bearer).data.cart
        showMessage("مدل‌ها منتقل شدند؛ تعداد و مبلغ نهایی سبد را بررسی کنید.")
    }

    private fun resetQuoteAfterGuestMerge() {
        redemptionOptions = null
        officialQuote = null
        previewAddress = null
        checkoutErrorFa = null
    }

    internal suspend fun creditStatement(owner: String,offset: Int): CreditPage {
        require(owner == commerceOwner && offset in 0..1_000_000)
        val token=checkNotNull(nativeAuth.authorizedHeaderOrNull())
        require(owner == commerceOwner)
        val page=NetworkModule.planning.credit(token,offset,25).data
        require(owner == commerceOwner && page.matches(owner,offset,25))
        return page
    }

    internal suspend fun creditReturns(owner: String,id: String): List<CreditReturn> {
        require(owner == commerceOwner && NATIVE_ORDER_ID.matches(id))
        val token=checkNotNull(nativeAuth.authorizedHeaderOrNull())
        require(owner == commerceOwner)
        val rows=NetworkModule.planning.returns(token,id).data.items
        require(owner == commerceOwner && rows.distinctBy { it.id }.size == rows.size &&
            rows.all { it.orderId == id && NATIVE_ORDER_ID.matches(it.id) && it.kind in setOf("RETURN","CANCEL") })
        return rows
    }

    private fun acceptPlannerCart(cart: NativeCart) {
        serverCart = cart
        resetQuoteAfterGuestMerge()
        serverCartErrorFa = null
    }

    fun refreshOfficialCart() = commerceAction {
        serverCart = commerce.cart(it).data.cart
    }

    fun changeOfficialCoupon(rawCode: String?) = commerceAction { bearer ->
        if (pendingCheckout || serverCart?.lines.isNullOrEmpty()) return@commerceAction
        val code = rawCode?.trim()?.toAsciiDigits()
        if (code != null && (code.length !in 1..64 || code.any(Char::isISOControl))) {
            showMessage("کد تخفیف را بررسی کنید.")
            return@commerceAction
        }
        // A lost response is reconciled by reloading the account cart.
        resetQuoteAfterGuestMerge()
        try {
            val response = if (code == null) commerce.removeCoupon(bearer)
                else commerce.applyCoupon(bearer, NativeCouponInput(code))
            currentCoroutineContext().ensureActive()
            serverCart = response.data.cart
        } catch (e: HttpException) {
            if (e.code() == 422) showMessage("کد تخفیف برای این سبد پذیرفته نشد.")
            else throw e
        }
    }

    fun addCustomerCartLine(variant: String, quantity: Int) = commerceAction { bearer ->
        val item = CartLineInput(variant, quantity)
        serverCart = commerce.add(bearer, UUID.randomUUID().toString(), item).data.cart
        showMessage("مدل انتخاب‌شده به سبد خرید حساب اضافه شد.")
    }

    fun setCustomerCartLine(line: NativeCartLine, qty: Int) = commerceAction { bearer ->
        require(serverCart?.lines?.any { it.variantId == line.variantId } == true)
        serverCart = if (qty <= 0) commerce.remove(bearer, UUID.randomUUID().toString(), line.variantId).data.cart
            else commerce.set(bearer, UUID.randomUUID().toString(), line.variantId, CartLineInput(line.variantId, qty)).data.cart
    }

    private fun commerceAction(work: suspend (String) -> Unit) {
        if (!userProfile.isLoggedIn || commerceJob?.isActive == true || planner.busy) return
        val session = purchaseGeneration
        serverCartBusy = true
        serverCartErrorFa = null
        commerceJob = viewModelScope.launch {
            try {
                val bearer = nativeAuth.authorizedHeaderOrNull() ?: error("signin")
                if (session == purchaseGeneration && userProfile.isLoggedIn) work(bearer)
            } catch (e: CancellationException) { throw e }
              catch (e: Exception) {
                  if (session == purchaseGeneration) {
                      serverCartErrorFa = if (e is IOException)
                          "نتیجهٔ درخواست مشخص نشد. ابتدا سبد خرید را دوباره دریافت کنید."
                      else purchaseReadError(e)
                      showMessage(serverCartErrorFa.orEmpty())
                  }
              } finally {
                  if (session == purchaseGeneration) serverCartBusy = false
              }
        }
    }

    fun prepareNativeCheckout() = commerceAction {
        val owner = checkNotNull(commerceOwner)
        pendingCheckout = checkoutJournal.pending(owner) != null
        refreshDeliveryGeography()
        serverCart = commerce.cart(it).data.cart
    }

    private suspend fun refreshDeliveryGeography() {
        deliveryGeography = null
        deliveryGeography = commerce.destinations().data.takeIf { it.version >= 1 && it.provinces.isNotEmpty() }
    }

    private suspend fun recoverRejectedCheckout(rejection: CheckoutRejection) {
        previewAddress = null
        officialQuote = null
        checkoutErrorFa = when (rejection) {
            CheckoutRejection.RESELECT_DESTINATION -> "روش یا محدودهٔ ارسال تغییر کرده است. مقصد را انتخاب و قیمت تازه را بررسی کنید."
            CheckoutRejection.REVIEW_QUOTE -> "ثبت انجام نشد. اطلاعات و برآورد را دوباره بررسی کنید."
        }
        if (rejection == CheckoutRejection.RESELECT_DESTINATION) refreshDeliveryGeography()
    }

    fun resetOfficialQuote() {
        if (serverCartBusy) return
        previewAddress = null
        officialQuote = null
        redemptionOptions = null
        checkoutErrorFa = null
    }

    fun previewCheckout(address: DeliveryAddress) = commerceAction { bearer ->
        if (pendingCheckout) return@commerceAction
        checkoutErrorFa = null
        previewAddress = null
        officialQuote = null
        redemptionOptions = null
        try {
            val response = commerce.preview(bearer, NativeCheckoutPreviewInput(address)).data
            serverCart = response.cart
            require(response.cart.lines.isNotEmpty())
            previewAddress = address
            officialQuote = response
        } catch (e: HttpException) {
            val rejection = checkoutRejection(e) ?: throw e
            recoverRejectedCheckout(rejection)
        }
    }

    internal fun loadRedemptionOptions(quote: NativeShippingQuote) = commerceAction { bearer ->
        val preview = officialQuote ?: return@commerceAction
        val now = System.currentTimeMillis()
        if (pendingCheckout || !preview.isQuoteCurrent(quote, serverCart, now)) return@commerceAction
        val beforePoints = preview.totalFor(quote)?.nonnegativeRial() ?: return@commerceAction
        redemptionOptions = null
        val options = try {
            commerce.redemption(bearer, quote.quoteId).data.options
        } catch (e: HttpException) {
            if (e.code() == 404) emptyList() else throw e
        }
        currentCoroutineContext().ensureActive()
        if (officialQuote == preview && preview.isQuoteCurrent(quote, serverCart, System.currentTimeMillis())) {
            val eligible = options.filter { it.matchesPayable(beforePoints) }.distinctBy { it.key }
            redemptionOptions = QuotedRedemptions(quote.quoteId, eligible)
        }
    }

    fun createNativeOrder(quote: NativeShippingQuote?, onOrder: (String) -> Unit,
        redemptionKey: String? = null) = commerceAction { bearer ->
        val owner = checkNotNull(commerceOwner)
        checkoutErrorFa = null
        val previous = checkoutJournal.pending(owner)
        val record = if (previous != null) {
            if (System.currentTimeMillis() - previous.createdAt !in 0..(23L * 60 * 60 * 1000)) {
                checkoutErrorFa = "مهلت پیگیری خودکار ثبت گذشته است. سفارش‌های حساب را بررسی کنید و از ثبت دوباره بپرهیزید."
                return@commerceAction
            }
            previous
        } else {
            val preview = requireNotNull(officialQuote)
            val chosen = requireNotNull(quote)
            if (!preview.isQuoteCurrent(chosen, serverCart, System.currentTimeMillis())) {
                officialQuote = null
                previewAddress = null
                checkoutErrorFa = "برآورد منقضی شده است. هزینه ارسال و قیمت را دوباره بررسی کنید."
                return@commerceAction
            }
            val address = requireNotNull(previewAddress)
            val beforePoints = requireNotNull(preview.totalFor(chosen)?.nonnegativeRial())
            val redemption = redemptionKey?.let { key ->
                redemptionOptions?.takeIf { it.quoteId == chosen.quoteId }?.options
                    ?.singleOrNull { it.key == key && it.matchesPayable(beforePoints) }
                    ?: run {
                        checkoutErrorFa = "تخفیف امتیازی تغییر کرده است؛ امتیازها را دوباره بررسی کنید."
                        return@commerceAction
                    }
            }
            val prices = redemption?.payableIrr?.toLong() ?: beforePoints
            val lines = preview.cart.lines.associate { it.variantId to it.quantity }
            check(lines.isNotEmpty() && lines.size == preview.cart.lines.size)
            JournaledCheckout(NativeCheckoutAttempt(UUID.randomUUID().toString(), NativeCheckoutInput(address, chosen.quoteId, "ANDROID_APP", redemption?.key),
                chosen.expiresAt, lines, prices), System.currentTimeMillis()).also {
                checkoutJournal.record(owner, it)
                pendingCheckout = true
            }
        }
        try {
            val created = commerce.checkout(bearer, record.attempt.key, record.attempt.input).data.order
            // Even if cart/amount differs, never start payment or silently make a second order.
            if (!NATIVE_ORDER_ID.matches(created.id)) error("invalid order response")
            checkoutJournal.resolve(owner)
            pendingCheckout = false
            officialQuote = null
            previewAddress = null
            serverCart = null
            redemptionOptions = null
            if (!created.matchesRequested(record.attempt)) {
                showMessage("جزئیات ثبت با برآورد یکسان نیست. پیش از پرداخت سفارش را بررسی کنید.")
            }
            onOrder(created.id)
        } catch (e: HttpException) {
            val rejection = checkoutRejection(e)
            // These exact responses left no order. An ambiguous response keeps the original key/body.
            if (rejection != null) {
                checkoutJournal.resolve(owner)
                pendingCheckout = false
                recoverRejectedCheckout(rejection)
            } else {
                checkoutErrorFa = "نتیجهٔ ثبت هنوز تأیید نشده است. برای همان درخواست «پیگیری ثبت سفارش» را بزنید."
            }
        } catch (e: IOException) {
            checkoutErrorFa = "اتصال هنگام ثبت قطع شد؛ برای جلوگیری از ثبت تکراری فقط همان درخواست را پیگیری کنید."
        }
    }

    private fun checkoutRejection(error: HttpException): CheckoutRejection? = runCatching {
        error.response()?.errorBody()?.use { body ->
            val source = body.source()
            if (body.contentLength() > 16_384 || source.request(16_385L)) return@use null
            checkoutRejection(source.buffer.readUtf8(), error.code())
        }
    }.getOrNull()

    internal fun openOwnedPayment(orderId: String, launchGateway: (MerchantPayment) -> Unit) {
        if (commerceJob?.isActive == true || launchingPayment || !userProfile.isLoggedIn || !NATIVE_ORDER_ID.matches(orderId)) return
        val session = purchaseGeneration
        commerceAction { bearer ->
            launchingPayment = true
            try {
                val order = purchases.order(bearer, orderId).data.order.toCustomerOrder(orderId)
                if (order.orderState != "PENDING_PAYMENT" || order.lastPaymentState !in setOf(null, "PENDING", "FAILED", "CANCELLED")) {
                    showMessage("این سفارش در وضعیت شروع پرداخت نیست.")
                    orderDetail = order
                    return@commerceAction
                }
                val total = checkNotNull(order.payableRial)
                require(total > 0)
                val key = checkoutJournal.paymentKey(orderId, order.lastPaymentState, order.paymentAttemptCount)
                if (key == null) {
                    showMessage("پرداخت قبلی هنوز تعیین تکلیف نشده است. ابتدا وضعیت همان سفارش را بررسی کنید.")
                    orderDetail = order
                    return@commerceAction
                }
                val result = commerce.pay(bearer, key, orderId).data.payment
                val payment = checkNotNull(MerchantPayment.from(order.id, result, total))
                if (session == purchaseGeneration) launchGateway(payment)
            } catch (e: CancellationException) { throw e }
              catch (_: Exception) {
                  if (session == purchaseGeneration) {
                      showMessage("درگاه تأیید نشد. وضعیت سفارش را بررسی کنید؛ پرداخت موفق فرض نمی‌شود.")
                  }
              } finally {
                  if (session == purchaseGeneration) launchingPayment = false
              }
        }
    }


    fun loadOrders(reset: Boolean = false) {
        if (!userProfile.isLoggedIn || orderListJob?.isActive == true ||
            (!reset && orderListTotal != null && !moreOrders)) return
        val session = purchaseGeneration
        val page = if (reset) 1 else nextOrderPage
        orderListLoading = true
        orderListErrorFa = null
        orderListJob = viewModelScope.launch {
            try {
                val bearer = nativeAuth.authorizedHeaderOrNull() ?: error("signin")
                val result = purchases.orders(bearer, page).data
                require(result.meta.page == page && result.meta.total >= 0 && result.meta.pages >= 0)
                val batch = result.items.map { it.toCustomerOrder() }
                if (session != purchaseGeneration) return@launch
                orders = ((if (reset) emptyList() else orders) + batch).distinctBy(Order::id)
                orderListTotal = result.meta.total
                moreOrders = page < result.meta.pages
                nextOrderPage = page + 1
            } catch (e: CancellationException) { throw e }
              catch (e: Exception) {
                  if (session == purchaseGeneration) orderListErrorFa = purchaseReadError(e)
              } finally {
                  if (session == purchaseGeneration) orderListLoading = false
              }
        }
    }

    fun loadOrder(id: String) {
        orderDetailJob?.cancel()
        orderDetail = null
        orderDetailLoading = false
        orderDetailErrorFa = null
        if (!userProfile.isLoggedIn || !NATIVE_ORDER_ID.matches(id)) return
        val session = purchaseGeneration
        orderDetailLoading = true
        orderDetailJob = viewModelScope.launch {
            try {
                val bearer = nativeAuth.authorizedHeaderOrNull() ?: error("signin")
                val result = purchases.order(bearer, id).data.order.toCustomerOrder(id)
                if (session == purchaseGeneration) orderDetail = result
            } catch (e: CancellationException) { throw e }
              catch (e: Exception) {
                  if (session == purchaseGeneration) orderDetailErrorFa = purchaseReadError(e, detail = true)
              } finally {
                  if (session == purchaseGeneration) orderDetailLoading = false
              }
        }
    }

    fun loadPublishedInvoices(reset: Boolean = false, orderId: String? = null) {
        if (!userProfile.isLoggedIn) return
        if (activeInvoiceOrderId != orderId) {
            invoiceQueryGeneration++
            invoiceListJob?.cancel()
            activeInvoiceOrderId = orderId
            nextInvoiceOffset = 0
            invoiceListTotal = null
            publishedInvoices = emptyList()
            moreInvoices = false
        } else if (invoiceListJob?.isActive == true || !reset && invoiceListTotal != null && !moreInvoices) return
        val session = purchaseGeneration
        val query = invoiceQueryGeneration
        val offset = if (reset) 0 else nextInvoiceOffset
        invoiceListLoading = true
        invoiceListErrorFa = null
        invoiceListJob = viewModelScope.launch {
            try {
                val bearer = nativeAuth.authorizedHeaderOrNull() ?: error("signin")
                val result = purchases.invoices(bearer, offset, orderId = orderId).data
                require(result.offset == offset && result.count >= 0 && result.limit in 1..100)
                if (session != purchaseGeneration || query != invoiceQueryGeneration) return@launch
                publishedInvoices = ((if (reset) emptyList() else publishedInvoices) + result.items).distinctBy { it.id }
                nextInvoiceOffset = offset + result.items.size
                invoiceListTotal = result.count
                if (orderId == null) unfilteredInvoiceCount = result.count
                moreInvoices = result.items.isNotEmpty() && nextInvoiceOffset < result.count
            } catch (e: CancellationException) { throw e }
              catch (e: Exception) {
                  if (session == purchaseGeneration && query == invoiceQueryGeneration) invoiceListErrorFa = purchaseReadError(e)
              } finally {
                  if (session == purchaseGeneration && query == invoiceQueryGeneration) invoiceListLoading = false
              }
        }
    }

    fun prepareInvoicePdf(invoiceId: String, onChooseDestination: (String) -> Unit) {
        if (!userProfile.isLoggedIn || invoicePdfBusy || readyInvoicePdf != null ||
            publishedInvoices.none { it.id == invoiceId } || !Regex("[A-Za-z0-9_-]{1,100}").matches(invoiceId)) return
        val session = purchaseGeneration
        invoicePdfBusy = true
        invoicePdfJob = viewModelScope.launch {
            try {
                val bearer = nativeAuth.authorizedHeaderOrNull() ?: error("signin")
                val manifest = if (invoiceId in invoicePdfAccepted) purchases.invoicePdfStatus(bearer, invoiceId).data.pdf
                    else purchases.requestInvoicePdf(bearer, invoiceId, invoicePdfKeys.getOrPut(invoiceId) {
                        UUID.randomUUID().toString()
                    }).data.pdf
                require(manifest.documentId == invoiceId && manifest.status in setOf("PENDING", "READY"))
                invoicePdfAccepted.add(invoiceId)
                if (manifest.status == "PENDING") {
                    showMessage("فاکتور در حال آماده‌سازی است. برای بررسی دوباره روی دریافت PDF بزنید.")
                    return@launch
                }
                val expectedCount = requireNotNull(manifest.byteCount)
                val expectedHash = requireNotNull(manifest.sha256).lowercase()
                require(expectedCount in 5..INVOICE_PDF_LIMIT && Regex("[0-9a-f]{64}").matches(expectedHash))
                val response = purchases.invoicePdfArtifact(bearer, invoiceId)
                if (!response.isSuccessful) {
                    response.errorBody()?.close()
                    throw HttpException(response)
                }
                val bytes = withContext(Dispatchers.IO) {
                    checkNotNull(response.body()).use { body ->
                        require(body.contentType()?.type == "application" && body.contentType()?.subtype == "pdf")
                        require(response.headers()["X-Content-SHA256"]?.lowercase() == expectedHash)
                        require(body.contentLength() == -1L || body.contentLength() == expectedCount.toLong())
                        verifiedInvoicePdf(body.byteStream(), expectedCount, expectedHash)
                    }
                }
                if (session != purchaseGeneration || !userProfile.isLoggedIn) return@launch
                readyInvoicePdf = bytes
                try { onChooseDestination("iraniyaragh-invoice.pdf") }
                catch (_: Exception) {
                    readyInvoicePdf = null
                    showMessage("انتخاب محل ذخیره در این دستگاه ممکن نیست.")
                }
            } catch (e: CancellationException) { throw e }
              catch (e: Exception) {
                  if (session == purchaseGeneration) showMessage(purchaseReadError(e))
              } finally {
                  if (session == purchaseGeneration) invoicePdfBusy = false
              }
        }
    }

    fun saveVerifiedInvoicePdf(destination: Uri?) {
        val pdf = readyInvoicePdf
        readyInvoicePdf = null
        if (pdf == null || destination == null || destination.scheme != "content" || !userProfile.isLoggedIn) return
        val session = purchaseGeneration
        invoicePdfBusy = true
        invoicePdfJob = viewModelScope.launch {
            try {
                withContext(Dispatchers.IO) {
                    checkNotNull(getApplication<Application>().contentResolver.openOutputStream(destination, "wt")).use { output ->
                        output.write(pdf)
                    }
                }
                if (session == purchaseGeneration) showMessage("فایل فاکتور ذخیره شد.")
            } catch (e: CancellationException) { throw e }
              catch (_: Exception) {
                  if (session == purchaseGeneration) showMessage("ذخیره فایل فاکتور انجام نشد.")
              } finally {
                  pdf.fill(0)
                  if (session == purchaseGeneration) invoicePdfBusy = false
              }
        }
    }

    private fun purchaseReadError(error: Exception, detail: Boolean = false): String = when {
        (error as? HttpException)?.code() == 401 || (error as? IllegalStateException)?.message == "signin" ->
            "نشست حساب معتبر نیست. لطفاً دوباره وارد شوید."
        detail && (error as? HttpException)?.code() in setOf(403, 404) ->
            "این سفارش یافت نشد یا به حساب شما تعلق ندارد."
        else -> "اطلاعات از سایت دریافت نشد. دوباره تلاش کنید."
    }

    private fun clearCustomerPurchases() {
        purchaseGeneration++
        chat?.close()
        chat = null
        doors.clear()
        planner.clear()
        hub.clear()
        feedback.clear()
        orderListJob?.cancel()
        orderDetailJob?.cancel()
        commerceJob?.cancel()
        commerceOwner = null
        serverCart = null
        redemptionOptions = null
        serverCartBusy = false
        serverCartErrorFa = null
        deliveryGeography = null
        officialQuote = null
        previewAddress = null
        pendingCheckout = false
        checkoutErrorFa = null
        launchingPayment = false
        browserReturn.take()
        requestedPaymentReturnOrder = null
        invoiceListJob?.cancel()
        invoicePdfJob?.cancel()
        readyInvoicePdf?.fill(0)
        readyInvoicePdf = null
        invoicePdfKeys.clear()
        invoicePdfAccepted.clear()
        invoicePdfBusy = false
        nextOrderPage = 1
        nextInvoiceOffset = 0
        invoiceQueryGeneration++
        activeInvoiceOrderId = null
        unfilteredInvoiceCount = null
        orderListLoading = false
        orderDetailLoading = false
        invoiceListLoading = false
        orderListErrorFa = null
        orderDetailErrorFa = null
        invoiceListErrorFa = null
        orderListTotal = null
        invoiceListTotal = null
        moreOrders = false
        moreInvoices = false
        orderDetail = null
        publishedInvoices = emptyList()
        orders = emptyList()
    }

    fun logout() {
        if (authBusy) return
        clearCustomerPurchases()
        runAuthOperation {
            val revoked = nativeAuth.logout()
            userProfile = UserProfile()
            addresses = emptyList()
            orders = emptyList()
            cartItems = emptyList()
            guestTransferKeys.clear()
            otpChallenge = null
            showMessage(if (revoked) "از حساب خارج شدید" else "از اپ خارج شدید؛ تأیید لغو نشست در سرور دریافت نشد")
        }
    }

    val unreadNotificationCount: Int get() = hub.unread ?: 0

    fun restoreCustomerSession() {
        if (userProfile.isLoggedIn || authBusy || otpChallenge != null) return
        runAuthOperation {
            try {
                val restored = nativeAuth.restoreAccount()
                if (restored != null) applyCustomerAccount(restored)
                else if (canRetryRestore) authExpiredPrompt = true
                canRetryRestore = false
            } catch (e: CancellationException) { throw e }
            catch (_: NativeReauthenticationRequired) {
                canRetryRestore = false
                authExpiredPrompt = false
                authErrorFa = "نشست قبلی قابل بازیابی نیست. دوباره با کد پیامکی وارد شوید."
            }
            catch (e: Exception) {
                canRetryRestore = true
                authErrorFa = "بازیابی حساب انجام نشد. اتصال را بررسی کنید و دوباره تلاش کنید."
            }
        }
    }

    init {
        loadCatalog()
        loadArticles()
        restoreCustomerSession()
    }
}
