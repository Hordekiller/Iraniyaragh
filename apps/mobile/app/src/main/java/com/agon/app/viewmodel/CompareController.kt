package com.agon.app.viewmodel

import android.content.Context
import androidx.compose.runtime.*
import com.agon.app.data.remote.*
import kotlinx.coroutines.*

internal class CompareController(context: Context, private val scope: CoroutineScope,
    private val catalog: LiveCatalogRepository, private val notify: (String) -> Unit) {
    private val prefs = context.getSharedPreferences("comparison",Context.MODE_PRIVATE)
    var slugs by mutableStateOf(prefs.getString("slugs",null).orEmpty().split(',')
        .filter(::validCompareSlug).distinct().take(COMPARE_LIMIT))
        private set
    var items by mutableStateOf<List<ProductDetailSnapshot>>(emptyList())
        private set
    var unavailable by mutableStateOf<List<String>>(emptyList())
        private set
    var loading by mutableStateOf(false)
        private set
    private var request: Job? = null

    fun toggle(slug: String) {
        val next = compareToggle(slugs,slug) ?: return notify(
            if (!validCompareSlug(slug)) "آدرس معتبر محصول دریافت نشد" else "حداکثر ۴ کالا را می‌توانید مقایسه کنید")
        slugs = next
        prefs.edit().putString("slugs",next.joinToString(",")).apply()
        notify(if (slug in next) "به فهرست مقایسه اضافه شد" else "از فهرست مقایسه حذف شد")
    }
    fun load() {
        request?.cancel()
        val want = slugs
        loading = true
        items = emptyList()
        unavailable = emptyList()
        request = scope.launch {
            val result = supervisorScope {
                want.map { slug -> async {
                    slug to try { catalog.productDetail(slug,includeRelated=false) }
                    catch (e: CancellationException) { throw e }
                    catch (_: Exception) { null }
                } }.awaitAll()
            }
            ensureActive()
            if (want != slugs) { loading = false; return@launch }
            items = result.mapNotNull { it.second }.distinctBy { it.product.id }
            unavailable = result.filter { it.second == null }.map { it.first }
            loading = false
        }
    }
}
