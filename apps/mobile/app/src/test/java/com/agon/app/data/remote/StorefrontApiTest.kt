package com.agon.app.data.remote

import com.agon.app.viewmodel.ChatController
import java.io.IOException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.serialization.encodeToString
import org.junit.Assert.*
import org.junit.Test

class StorefrontApiTest {
    private val json = NetworkModule.json
    private val slide = HighlightSlide("photo", "نصب", "IMAGE", "/media/photo.jpg", href = "/blog/hinge")
    private val group = HighlightGroup("guide", "راهنما", "/media/cover.jpg", listOf(slide))

    @Test fun publishedImagesHaveStoreUrlsAndOnlyInternalActions() {
        val feed = json.decodeFromString<Envelope<HighlightsFeed>>(
            """{"data":{"highlights":[{"id":"guide","title":"راهنما","coverUrl":"/media/cover.jpg",
            "slides":[{"id":"photo","kind":"IMAGE","alt":"نصب","url":"/media/photo.jpg","href":"/blog/hinge"}]}]}}"""
        )
        val result = feed.data.visibleGroups().single()
        assertEquals("https://iraniyaragh.com/media/cover.jpg", result.coverUrl)
        assertEquals("/blog/hinge", result.slides.single().href)
        listOf("https://example.org", "//example.org", "/products/../admin", "/blog/test?x=1", "/auth/login").forEach {
            assertNull(slide.copy(href = it).validated()?.href)
        }
    }

    @Test fun invalidMediaHidesOnlyItsGroupAndVideoNeedsPoster() {
        val video = slide.copy(kind = "VIDEO", url = "/media/watch.mp4")
        val invalid = listOf(video, slide.copy(kind = "OTHER"), slide.copy(url = "https://example.org/track"),
            slide.copy(url = "file:///private/icon.png"))
        invalid.forEach {
            val bad = group.copy(id = "bad", slides = listOf(slide, it))
            assertEquals(listOf("guide"), HighlightsFeed(listOf(bad, group, group)).visibleGroups().map { g -> g.id })
        }
        assertNotNull(video.copy(posterUrl = "/media/poster.jpg").validated())
    }

    private class FakeSupport : SupportApi {
        var conversation = Conversation(emptyList())
        var fail = false
        val requests = mutableListOf<ChatInput>()
        var waiting: CompletableDeferred<Unit>? = null
        override suspend fun history(bearer: String): Envelope<Conversation> {
            waiting?.await()
            return Envelope(conversation)
        }
        override suspend fun send(bearer: String, input: ChatInput): Envelope<ChatReceipt> {
            requests.add(input)
            if (fail) throw IOException()
            return Envelope(ChatReceipt(ChatMessage("m", input.content, "CUSTOMER", "2026-01-01T00:00:00.000Z")))
        }
    }

    private val api = FakeSupport()
    private val chat = ChatController(CoroutineScope(Dispatchers.Unconfined), api) { "test-only" }

    @Test fun contactRequiresConfirmationAndUsesOnlyTheServerMobile() {
        api.conversation = Conversation(emptyList(), ContactRequest(true, "00000000000"))
        chat.refresh()
        chat.edit("راهنمایی")
        chat.confirm("1")
        chat.send()
        assertTrue(api.requests.isEmpty())
        chat.confirm("کاربر آزمایشی")
        chat.send()
        assertEquals(ContactInput("کاربر آزمایشی", "00000000000"), api.requests.single().contact)
        assertFalse(chat.needsContact)
    }

    @Test fun timeoutKeepsTheDraftAndRetryKeyAndDoesNotInventAReceipt() {
        chat.refresh()
        api.fail = true
        chat.edit("پیام آزمایشی")
        chat.send()
        assertTrue(chat.thread?.messages?.isEmpty() == true)
        assertNotNull(chat.sendError)
        assertFalse(json.encodeToString(api.requests.first()).contains("contact"))
        api.fail = false
        chat.send()
        assertEquals(2, api.requests.size)
        assertEquals(api.requests[0], api.requests[1])
        assertEquals("پیام آزمایشی", chat.thread?.messages?.single()?.content)
        assertEquals("", chat.draft)
    }

    @Test fun ownerAuthorizationLossClearsPrivateHistoryDraftAndPendingSend() {
        var bearer: String? = "test-only"
        val api = FakeSupport()
        val chat = ChatController(CoroutineScope(Dispatchers.Unconfined), api) { bearer }
        chat.refresh()
        chat.edit("private synthetic draft")
        bearer = null
        chat.send()
        assertTrue(chat.expired)
        assertTrue(api.requests.isEmpty())
        assertNull(chat.thread)
        assertEquals("", chat.draft)
        assertFalse(chat.canSend)
    }

    @Test fun lateReadCannotOverwriteReceiptOrReturnAfterSignOut() {
        chat.refresh()
        val suspended = CompletableDeferred<Unit>()
        api.waiting = suspended
        chat.refresh()
        chat.edit("پیام")
        chat.send()
        suspended.complete(Unit)
        assertEquals(1, chat.thread?.messages?.size)
        val suspendedAgain = CompletableDeferred<Unit>()
        api.waiting = suspendedAgain
        chat.refresh()
        chat.edit("پیش‌نویس")
        chat.close()
        suspendedAgain.complete(Unit)
        chat.refresh()
        assertNull(chat.thread)
        assertEquals("", chat.draft)
        assertFalse(chat.canSend)
    }
}
