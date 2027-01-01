package com.agon.app.data.remote

import kotlinx.serialization.Serializable
import retrofit2.http.Body
import retrofit2.http.GET
import retrofit2.http.Header
import retrofit2.http.POST

internal interface HighlightsApi {
    @GET("catalog/homepage-highlights")
    suspend fun read(): Envelope<HighlightsFeed>
}

@Serializable
internal data class HighlightsFeed(val highlights: List<HighlightGroup>) {
    fun visibleGroups() = highlights.mapNotNull { group ->
        val cover = publicBlogImage(group.coverUrl) ?: return@mapNotNull null
        val slides = group.slides.mapNotNull { it.validated() }
        if (group.title.isBlank() || slides.isEmpty() || slides.size != group.slides.size) null
        else group.copy(coverUrl = cover, slides = slides)
    }.distinctBy { it.id }
}

@Serializable
internal data class HighlightGroup(
    val id: String,
    val title: String,
    val coverUrl: String,
    val slides: List<HighlightSlide>,
)

private val storeLink = Regex("/(?:products|categories|blog)/[a-zA-Z0-9_-]{1,180}")

@Serializable
internal data class HighlightSlide(
    val id: String,
    val alt: String,
    val kind: String,
    val url: String,
    val posterUrl: String? = null,
    val caption: String? = null,
    val href: String? = null,
    val ctaLabel: String? = null,
) {
    fun validated(): HighlightSlide? {
        val media = publicBlogImage(url) ?: return null
        val poster = publicBlogImage(posterUrl)
        if (kind != "IMAGE" && !(kind == "VIDEO" && poster != null)) return null
        return copy(url = media, posterUrl = poster, href = href?.takeIf(storeLink::matches))
    }
}

internal interface SupportApi {
    @GET("customers/me/support-chat")
    suspend fun history(@Header("Authorization") bearer: String): Envelope<Conversation>

    @POST("customers/me/support-chat")
    suspend fun send(@Header("Authorization") bearer: String, @Body input: ChatInput): Envelope<ChatReceipt>
}

@Serializable
internal data class Conversation(val messages: List<ChatMessage>, val contact: ContactRequest? = null)

@Serializable
internal data class ContactRequest(val required: Boolean, val verifiedMobile: String? = null)

@Serializable
internal data class ChatMessage(
    val id: String,
    val content: String,
    val sender: String,
    val createdAt: String,
    val hasImage: Boolean = false,
)

@Serializable
internal data class ChatReceipt(val message: ChatMessage)

@Serializable
internal data class ContactInput(val name: String, val mobile: String)

@Serializable
internal data class ChatInput(val clientKey: String, val content: String, val contact: ContactInput? = null)
