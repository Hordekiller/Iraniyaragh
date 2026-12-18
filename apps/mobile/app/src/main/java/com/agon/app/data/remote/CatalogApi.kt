package com.agon.app.data.remote

import retrofit2.http.GET
import retrofit2.http.Path
import retrofit2.http.Query

interface CatalogApi {
    @GET("catalog/categories")
    suspend fun categories(): Envelope<ItemListData<CategoryDto>>

    @GET("catalog/brands")
    suspend fun brands(): Envelope<ItemListData<BrandDto>>

    @GET("catalog/products")
    suspend fun products(
        @Query("page") page: Int = 1,
        @Query("perPage") perPage: Int = 100,
        @Query("categoryId") categoryId: String? = null,
        @Query("brandId") brandId: String? = null,
        @Query("minPrice") minPrice: Long? = null,
        @Query("maxPrice") maxPrice: Long? = null,
        @Query("available") available: Boolean? = null,
        @Query("sortBy") sortBy: String? = null,
        @Query("sortDir") sortDir: String? = null,
    ): Envelope<ProductListData>

    @GET("catalog/products/{idOrSlug}")
    suspend fun product(
        @Path("idOrSlug") idOrSlug: String,
    ): Envelope<ProductDetailData>

    @GET("search/products")
    suspend fun searchProducts(
        @Query("q") query: String,
        @Query("page") page: Int = 1,
        @Query("perPage") perPage: Int = 24,
        @Query("sortBy") sortBy: String = "relevance",
    ): Envelope<SearchData>

    @GET("inventory/public/availability")
    suspend fun availability(
        @Query("variantIds") variantIds: String,
    ): AvailabilityResponse
}
