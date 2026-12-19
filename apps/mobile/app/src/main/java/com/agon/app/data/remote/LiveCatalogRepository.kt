package com.agon.app.data.remote

import com.agon.app.data.Brand
import com.agon.app.data.Category
import com.agon.app.data.Product
import kotlinx.coroutines.async
import kotlinx.coroutines.supervisorScope
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock

data class CatalogSnapshot(
    val categories: List<Category>,
    val brands: List<Brand>,
    val products: List<Product>,
    val maxPriceToman: Long,
    val productsFailed: Boolean = false,
)

data class SearchSnapshot(
    val products: List<Product>,
    val correctedQuery: String?,
)

data class ProductDetailSnapshot(
    val product: Product,
    val relatedProducts: List<Product>,
    val startingMoney: MoneyDto? = null,
)

class LiveCatalogRepository(
    private val api: CatalogApi = NetworkModule.catalogApi,
) {
    private val mutex = Mutex()
    private var lookupsLoaded = false
    private var categoryDtos: List<CategoryDto> = emptyList()
    private var brandDtos: List<BrandDto> = emptyList()
    private var categories: List<Category> = emptyList()
    private var brands: List<Brand> = emptyList()

    suspend fun loadCatalog(): CatalogSnapshot = mutex.withLock {
        if (!lookupsLoaded) {
            fetchAndStoreLookups()
        }

        var productsFailed = false
        val items = runCatching {
            fetchProductItems()
        }.getOrElse {
            productsFailed = true
            emptyList()
        }

        val categoryById = categories.associateBy { it.id }
        val brandById = brands.associateBy { it.id }
        val products = items
            .distinctBy { it.id }
            .map { dto ->
                dto.toProduct(
                    category = dto.categoryId?.let { categoryById[it] },
                    brand = dto.brandId?.let { brandById[it] },
                )
            }

        CatalogSnapshot(
            categories = categories,
            brands = brands,
            products = products,
            maxPriceToman = products.maxOfOrNull { it.minPrice } ?: 0L,
            productsFailed = productsFailed,
        )
    }

    private suspend fun fetchProductItems(): List<ProductListItemDto> {
        val pageSize = 48
        val first = api.products(page = 1, perPage = pageSize)
        val items = first.data.items.toMutableList()
        val pages = (first.data.meta?.pages ?: 1).coerceAtLeast(1).coerceAtMost(10)
        for (page in 2..pages) {
            val result = runCatching {
                api.products(page = page, perPage = pageSize).data.items
            }.getOrElse { break }
            items += result
        }
        return items
    }

    suspend fun search(query: String): SearchSnapshot {
        val clean = query.trim()
        if (clean.isEmpty()) return SearchSnapshot(emptyList(), null)
        ensureLookups()
        val response = api.searchProducts(query = clean)
        val categoryById = categories.associateBy { it.id }
        val brandById = brands.associateBy { it.id }
        val products = response.data.items.map { dto ->
            dto.toProduct(
                category = dto.categoryId?.let { categoryById[it] },
                brand = dto.brandId?.let { brandById[it] },
            )
        }
        return SearchSnapshot(
            products = products,
            correctedQuery = response.data.correctedQuery,
        )
    }

    suspend fun productDetail(idOrSlug: String, includeRelated: Boolean = true): ProductDetailSnapshot {
        ensureLookups()
        val dto = api.product(idOrSlug).data.product
        val availability = runCatching {
            val variantIds = dto.variants
                .filter { it.isActive }
                .map { it.id }
                .filter { it.isNotBlank() }
                .distinct()
                .take(100)
            if (variantIds.isEmpty()) {
                emptyMap()
            } else {
                val response = api.availability(variantIds.joinToString(","))
                (response.data?.items ?: response.items)
                    .associate { it.variantId to it.status }
            }
        }.getOrDefault(emptyMap())

        val categoryById = categories.associateBy { it.id }
        val brandById = brands.associateBy { it.id }
        val category = dto.categoryId?.let { categoryById[it] }
        val brand = dto.brandId?.let { brandById[it] }
        val product = dto.toProduct(category, brand, availability)

        val related = if (!includeRelated) emptyList() else runCatching {
            val categoryId = dto.categoryId ?: return@runCatching emptyList()
            api.products(page = 1, perPage = 9, categoryId = categoryId)
                .data.items
                .filter { it.id != dto.id }
                .take(6)
                .map { item ->
                    item.toProduct(
                        category = item.categoryId?.let { categoryById[it] },
                        brand = item.brandId?.let { brandById[it] },
                    )
                }
        }.getOrDefault(emptyList())

        return ProductDetailSnapshot(
            product = product.copy(relatedProductIds = related.map { it.id }),
            relatedProducts = related,
            startingMoney = dto.startingPrice?.takeIf { it.nonnegativeRial() != null },
        )
    }

    private suspend fun ensureLookups() {
        mutex.withLock {
            if (!lookupsLoaded) fetchAndStoreLookups()
        }
    }

    private suspend fun fetchAndStoreLookups() {
        supervisorScope {
            val categoriesDeferred = async {
                runCatching { api.categories().data.items }.getOrDefault(emptyList())
            }
            val brandsDeferred = async {
                runCatching { api.brands().data.items }.getOrDefault(emptyList())
            }
            categoryDtos = categoriesDeferred.await()
            brandDtos = brandsDeferred.await()
        }
        categories = flattenPublicCategories(categoryDtos).map { it.toCategory() }
        brands = brandDtos.map { it.toBrand() }
        lookupsLoaded = categoryDtos.isNotEmpty() && brandDtos.isNotEmpty()
    }
}
