package com.agon.app.data.remote

import com.agon.app.data.StockStatus

internal const val COMPARE_LIMIT = 4
private val compareSlug = Regex("[\\p{L}\\p{N}]+(?:-[\\p{L}\\p{N}]+)*")
internal fun validCompareSlug(value: String) = value.length in 1..250 && compareSlug.matches(value)

internal fun compareToggle(slugs: List<String>, slug: String): List<String>? = when {
    slug in slugs -> slugs - slug
    slugs.size >= COMPARE_LIMIT || !validCompareSlug(slug) -> null
    else -> slugs + slug
}

internal data class CompareRow(val label: String, val values: List<String?>, val technical: Boolean = false) {
    // Lack of data is not evidence that the actual specifications differ.
    val different: Boolean get() = values.filterNotNull().distinct().size > 1
}
internal fun compareRows(items: List<ProductDetailSnapshot>): List<CompareRow> {
    val products = items.map { it.product }
    val categoryKeys = products.map { it.categoryId.takeIf(String::isNotBlank) ?: "@${it.id}" }
    val differentCategories = categoryKeys.distinct().size > 1
    val groups = products.map { it.technicalSpecs.groupBy({ spec -> spec.keyFa }, { spec -> spec.valueFa }) }
    val dynamic = linkedMapOf<Pair<String,String>,String>()
    groups.forEachIndexed { index, specs ->
        specs.keys.forEach { label ->
            val category = categoryKeys[index]
            dynamic[category to label] = if (!differentCategories) label else "$label (${products[index].categoryFa.ifBlank { products[index].titleFa }})"
        }
    }
    fun text(value: String) = value.takeIf(String::isNotBlank)
    return listOf(
        CompareRow("دسته‌بندی",products.map { text(it.categoryFa) }),
        CompareRow("برند",products.map { text(it.brandFa) }),
        CompareRow("قیمت پایه از سایت",items.map { it.startingMoney?.purchaseLabel() }),
        CompareRow("موجودی",products.map { when (it.stockStatus) {
            StockStatus.IN_STOCK, StockStatus.LOW_STOCK -> "موجود"
            StockStatus.OUT_OF_STOCK -> "ناموجود"
            StockStatus.UNKNOWN -> null
        } }),
        CompareRow("مدل‌ها", products.map { product ->
            text(product.variants.filter { it.id.isNotBlank() }.map { it.labelFa }.distinct().sorted().joinToString("، "))
        })
    ) + dynamic.map { (key,title) ->
        CompareRow(title,groups.mapIndexed { index,list ->
            if (categoryKeys[index] == key.first) list[key.second]?.distinct()?.sorted()?.joinToString("، ") else null
        },technical = true)
    }
}
