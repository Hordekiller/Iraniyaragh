package com.agon.app.data.remote

import android.graphics.Color
import android.graphics.drawable.ColorDrawable
import android.text.Html
import android.text.style.ImageSpan
import android.text.style.RelativeSizeSpan
import android.text.style.BulletSpan
import com.agon.app.data.Article
import com.agon.app.data.ArticleBlock
import java.net.URI
import kotlinx.serialization.Serializable
import retrofit2.http.GET
import retrofit2.http.Path
import retrofit2.http.Query

@Serializable
data class BlogImageDto(val url: String, val width: Int = 0, val height: Int = 0, val alt: String? = null)

@Serializable
data class BlogArticleDto(
    val slug: String, val title: String, val excerpt: String, val cover: BlogImageDto? = null,
    val cardCover: BlogImageDto? = null, val tags: List<String> = emptyList(), val publishedAt: String,
    val readingMinutes: Int, val bodyHtml: String? = null,
)

@Serializable
data class BlogArticleData(val post: BlogArticleDto? = null, val redirectSlug: String? = null)

interface BlogApi {
    @GET("blog/posts")
    suspend fun list(@Query("page") page: Int): Envelope<ItemListData<BlogArticleDto>>

    @GET("blog/posts/{slug}")
    suspend fun get(@Path("slug") slug: String): Envelope<BlogArticleData>
}

private val publicStore = URI.create("https://iraniyaragh.com")
private val publicBlogSlug = Regex("[\\p{L}0-9_-]{1,170}")

/** Do not load remote tracking pixels, non-HTTPS URLs, credentials or confusing redirect origins. */
internal fun publicBlogImage(value: String?): String? {
    val raw = value?.takeIf { it.isNotBlank() && it.length <= 1600 } ?: return null
    return try {
        val uri = publicStore.resolve(URI.create(raw))
        if (uri.scheme == "https" && uri.host == "iraniyaragh.com" &&
            uri.userInfo == null && uri.port == -1 && uri.fragment == null &&
            uri.rawPath.startsWith("/") && !uri.rawPath.contains('\\')) uri.toASCIIString() else null
    } catch (_: IllegalArgumentException) {
        null
    }
}

class BlogRepository(private val api: BlogApi = NetworkModule.blogApi) {
    suspend fun list(page: Int): Pair<List<Article>, Boolean> {
        val result = api.list(page).data
        return result.items.filter { publicBlogSlug.matches(it.slug) && it.title.isNotBlank() }.map { it.map(false) } to
            (page < (result.meta?.pages ?: 1))
    }

    suspend fun read(slug: String): Article? {
        if (!publicBlogSlug.matches(slug)) return null
        val primary = api.get(slug).data
        val redirect = primary.redirectSlug
        val result = if (primary.post == null && redirect != null && redirect != slug && publicBlogSlug.matches(redirect)) {
            api.get(redirect).data.post
        } else primary.post
        return result?.takeIf { publicBlogSlug.matches(it.slug) }?.map(true)
    }

    private fun BlogArticleDto.map(detail: Boolean): Article {
        val image = if (detail) cover ?: cardCover else cardCover ?: cover
        val blocks = if (detail) blogBlocks(bodyHtml.orEmpty()) else emptyList()
        return Article(slug, title, tags.firstOrNull().orEmpty().ifBlank { "مجله ایرانی یراق" },
            readingMinutes.coerceAtLeast(0), publishedAt.substringBefore('T'), excerpt,
            blocks.filterIsInstance<ArticleBlock.Text>().map { it.value }, 0, emptyList(),
            publicBlogImage(image?.url), image?.alt, blocks)
    }
}

private fun blogBlocks(html: String): List<ArticleBlock> {
    if (html.isBlank()) return emptyList()
    val parsed = Html.fromHtml(html, Html.FROM_HTML_MODE_COMPACT, {
        ColorDrawable(Color.TRANSPARENT).apply { setBounds(0, 0, 1, 1) }
    }, null)
    return buildList {
        fun addText(start: Int, end: Int) {
            var offset = start
            parsed.subSequence(start, end).toString().split('\n').forEach { line ->
                val stop = offset + line.length
                if (line.isNotBlank()) {
                    // Android's HTML reader marks headings and list items with spans.
                    val heading = parsed.getSpans(offset, stop, RelativeSizeSpan::class.java).any { it.sizeChange > 1f }
                    val bullet = parsed.getSpans(offset, stop, BulletSpan::class.java).isNotEmpty()
                    val prefix = if (bullet) "• " else ""
                    add(ArticleBlock.Text(prefix + line.trim(), heading))
                }
                offset = stop + 1
            }
        }
        var start = 0
        for (span in parsed.getSpans(0, parsed.length, ImageSpan::class.java).sortedBy { parsed.getSpanStart(it) }) {
            val at = parsed.getSpanStart(span)
            if (at >= start) {
                addText(start, at)
                publicBlogImage(span.source)?.let { add(ArticleBlock.Image(it)) }
                start = parsed.getSpanEnd(span)
            }
        }
        addText(start, parsed.length)
    }
}
