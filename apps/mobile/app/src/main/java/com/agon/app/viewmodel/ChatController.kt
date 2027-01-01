package com.agon.app.viewmodel

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import com.agon.app.data.remote.ChatInput
import com.agon.app.data.remote.ContactInput
import com.agon.app.data.remote.Conversation
import com.agon.app.data.remote.SupportApi
import com.agon.app.data.remote.NativeReauthenticationRequired
import java.util.UUID
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.launch
import retrofit2.HttpException

private val contactName = Regex("[\\p{L}\\p{M}][\\p{L}\\p{M} ‌'’-]{1,99}")

// Each instance belongs to one signed-in account. Never persist drafts or private history.
internal class ChatController(
    private val scope: CoroutineScope,
    private val api: SupportApi,
    private val authorization: suspend () -> String?,
) {
    var thread by mutableStateOf<Conversation?>(null)
        private set
    var draft by mutableStateOf("")
        private set
    var contact by mutableStateOf<ContactInput?>(null)
        private set
    var reading by mutableStateOf(false)
        private set
    var sending by mutableStateOf(false)
        private set
    var readError by mutableStateOf<String?>(null)
        private set
    var sendError by mutableStateOf<String?>(null)
        private set
    var expired by mutableStateOf(false)
        private set
    private var readJob: Job? = null
    private var sendJob: Job? = null
    private var revision = 0
    private var pending: ChatInput? = null
    private var closed = false

    val needsContact get() = thread?.contact?.required == true && contact == null
    val canSend get() = !closed && !sending && !expired && thread != null && !needsContact &&
        draft.isNotBlank() && draft.length <= 2000 && '\u0000' !in draft

    fun edit(value: String) {
        if (!sending && value.length <= 2000) {
            draft = value
            sendError = null
        }
    }

    fun confirm(name: String) {
        val mobile = thread?.contact?.verifiedMobile ?: return
        if (contactName.matches(name.trim())) contact = ContactInput(name.trim(), mobile)
    }

    fun changeName() { if (!sending) contact = null }

    fun refresh() {
        if (closed || reading || sending || expired) return
        val started = revision
        reading = true
        readJob = scope.launch {
            try {
                val bearer = authorization() ?: return@launch expire()
                ensureActive()
                if (revision != started) return@launch
                val result = api.history(bearer).data
                ensureActive()
                if (revision != started) return@launch
                if (result.contact?.required != true || contact?.mobile != result.contact.verifiedMobile) contact = null
                thread = result
                readError = null
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                if (revision == started) handleError(e, writing = false)
            } finally {
                reading = false
            }
        }
    }

    fun send() {
        if (!canSend) return
        val content = draft.trim()
        // A concurrent history response must not replace a newer receipt. Leave a
        // rotating auth refresh alone even if its read has become obsolete.
        revision++
        val input = pending?.takeIf { it.content == content }
            ?.copy(contact = contact) ?: ChatInput(UUID.randomUUID().toString(), content, contact)
        pending = input
        sending = true
        sendError = null
        sendJob = scope.launch {
            try {
                val bearer = authorization() ?: return@launch expire()
                ensureActive()
                val message = api.send(bearer, input).data.message
                ensureActive()
                check(message.sender == "CUSTOMER" && message.content == input.content)
                val messages = thread?.messages.orEmpty()
                thread = Conversation((messages + message).distinctBy { it.id }.takeLast(50))
                contact = null
                pending = null
                draft = ""
                readError = null
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                handleError(e, writing = true)
            } finally {
                sending = false
            }
        }
    }

    private fun expire() {
        expired = true
        revision++
        thread = null
        contact = null
        pending = null
        draft = ""
        sendError = null
        readError = "نشست شما پایان یافته است. دوباره وارد شوید."
    }

    private fun handleError(error: Exception, writing: Boolean) {
        if (error is NativeReauthenticationRequired) return expire()
        val message = when ((error as? HttpException)?.code()) {
            401, 403 -> return expire()
            404 -> {
                thread = null
                contact = null
                readError = "گفت‌وگو فعلاً در دسترس نیست."
                return
            }
            400 -> {
                contact = null
                "نام و متن پیام را بررسی کنید."
            }
            429 -> "کمی صبر کنید و دوباره تلاش کنید."
            else -> if (writing) "ارسال تأیید نشد. برای تلاش دوباره، ارسال را بزنید."
                else "دریافت پیام‌ها ناموفق بود."
        }
        if (writing) sendError = message else readError = message
    }

    fun close() {
        closed = true
        readJob?.cancel()
        sendJob?.cancel()
        thread = null
        contact = null
        pending = null
        draft = ""
    }
}
