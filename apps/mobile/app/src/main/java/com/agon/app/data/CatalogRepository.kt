package com.agon.app.data

/** Optional content stays empty until a verified server source is connected. */
object CatalogRepository {
    val articles: List<Article> = emptyList()
    val faqs: List<FaqItem> = emptyList()
    val popularSearches: List<String> = emptyList()
}
