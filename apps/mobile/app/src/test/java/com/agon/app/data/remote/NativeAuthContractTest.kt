package com.agon.app.data.remote

import java.io.IOException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.async
import kotlinx.coroutines.delay
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.SerializationException
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.ResponseBody.Companion.toResponseBody
import okio.Buffer
import retrofit2.HttpException
import retrofit2.Response
import org.junit.Assert.*
import org.junit.Test

class NativeAuthContractTest {
    private val instance = "a".repeat(43)
    private val previous = "b".repeat(43)
    private val next = "c".repeat(43)
    private val result = NativeSessionDto("bearer-only", "Bearer", 600, next, "active",
        NativePrincipalDto("synthetic-customer", "CUSTOMER_OTP", emptyList()))
    private class Store(var saved: String?, private val instance: String) : NativeCredentialStore {
        var saveFailure: IOException? = null
        var removeFailure: IOException? = null
        override suspend fun instanceId() = instance
        override suspend fun refreshToken() = saved
        override suspend fun saveRefreshToken(token: String) {
            saveFailure?.let { throw it }
            saved = token
        }
        override suspend fun clearRefreshToken() {
            removeFailure?.let { throw it }
            saved = null
        }
    }
    private open class Api : NativeAuthApi {
        override suspend fun requestOtp(body: AndroidOtpRequest): Envelope<OtpChallengeDto> = error("unexpected")
        override suspend fun verifyOtp(body: AndroidOtpVerify): Envelope<NativeSessionDto> = error("unexpected")
        override suspend fun refresh(body: AndroidSessionRequest): Envelope<NativeSessionDto> = error("unexpected")
        override suspend fun logout(body: AndroidSessionRequest): Envelope<EmptyData> = error("unexpected")
        override suspend fun account(authorization: String): Envelope<CustomerAccountData> = error("unexpected")
        override suspend fun initializeAccount(authorization: String, body: EmptyData): Envelope<CustomerAccountData> = error("unexpected")
    }
    @Test fun canonicalizesDigitsAndRejectsNonIranianOrShortMobile() {
        assertEquals("+989000000001", normalizeCustomerMobile("۰۹۰۰۰۰۰۰۰۰۱"))
        assertEquals("+989000000001", normalizeCustomerMobile("+989000000001"))
        assertNull(normalizeCustomerMobile("+123000000000"))
        assertNull(normalizeCustomerMobile("090000"))
    }

    @Test fun requiresCustomerOnlyTokenAndMatchingNativeRequest(): Unit = runBlocking {
        val store = Store(null, instance)
        val api = object : Api() {
            override suspend fun requestOtp(body: AndroidOtpRequest): Envelope<OtpChallengeDto> {
                assertEquals(AndroidOtpRequest("+989000000001", ANDROID_OTP_CLIENT, instance), body)
                return Envelope(OtpChallengeDto("native-challenge", 300, 60, "unknown_result"))
            }
            override suspend fun verifyOtp(body: AndroidOtpVerify): Envelope<NativeSessionDto> {
                assertEquals(AndroidOtpVerify("native-challenge", "001122", ANDROID_OTP_CLIENT, instance), body)
                return Envelope(result)
            }
            override suspend fun account(authorization: String): Envelope<CustomerAccountData> {
                assertEquals("Bearer bearer-only", authorization)
                return Envelope(CustomerAccountData(CustomerAccountDto("synthetic-account", "+989000000001", version = 1)))
            }
        }
        val repo = NativeAuthRepository(api, store, { 10L })
        assertEquals("unknown_result", repo.requestOtp("09000000001").deliveryStatus)
        assertThrows(IllegalArgumentException::class.java) {
            runBlocking { repo.verifyOtp("native-challenge", "00112") }
        }
        assertEquals("synthetic-account", repo.verifyOtp("native-challenge", "001122").id)
        assertEquals(next, store.saved)
        assertThrows(IllegalArgumentException::class.java) {
            assertCustomerSession(result.copy(principal = result.principal.copy(authenticationLevel = "STAFF_MFA")))
        }
        assertThrows(IllegalArgumentException::class.java) {
            assertCustomerSession(result.copy(principal = result.principal.copy(permissions = listOf("staff"))))
        }
    }

    @Test fun concurrentRequestsShareOneInstanceBoundRotation(): Unit = runBlocking {
        var requests = 0
        val store = Store(previous, instance)
        val api = object : Api() {
            override suspend fun refresh(body: AndroidSessionRequest): Envelope<NativeSessionDto> {
                assertEquals(AndroidSessionRequest(previous, instance), body)
                requests++
                delay(10)
                return Envelope(result)
            }
        }
        val repo = NativeAuthRepository(api, store, { 10L })
        val first = async { repo.authorizedHeaderOrNull() }
        val second = async { repo.authorizedHeaderOrNull() }
        assertEquals("Bearer bearer-only", first.await())
        assertEquals("Bearer bearer-only", second.await())
        assertEquals(1, requests)
        assertEquals(next, store.saved)
    }

    @Test fun offlineBeforeSocketDoesNotDestroySessionAndReconnectCanRotate(): Unit = runBlocking {
        for (error in listOf(java.net.UnknownHostException(), java.net.ConnectException(), java.net.NoRouteToHostException())) {
            var attempts = 0
            val store = Store(previous, instance)
            val api = object : Api() {
                override suspend fun refresh(body: AndroidSessionRequest): Envelope<NativeSessionDto> {
                    assertEquals(AndroidSessionRequest(previous, instance), body)
                    if (++attempts == 1) throw error
                    return Envelope(result)
                }
            }
            val repo = NativeAuthRepository(api, store, { 10L })
            assertThrows(IOException::class.java) { runBlocking { repo.authorizedHeaderOrNull() } }
            assertEquals(previous, store.saved)
            assertEquals("Bearer bearer-only", repo.authorizedHeaderOrNull())
            assertEquals(next, store.saved)
            assertEquals(2, attempts)
        }
    }

    @Test fun doesNotReplayAnAmbiguouslyRotatedCredential(): Unit = runBlocking {
        var requests = 0
        val store = Store(previous, instance)
        val api = object : Api() {
            override suspend fun refresh(body: AndroidSessionRequest): Envelope<NativeSessionDto> {
                requests++
                throw IOException("synthetic timeout")
            }
        }
        val repo = NativeAuthRepository(api, store, { 10L })
        assertThrows(IOException::class.java) { runBlocking { repo.authorizedHeaderOrNull() } }
        assertNull(store.saved)
        assertNull(repo.authorizedHeaderOrNull())
        assertEquals(1, requests)
    }

    @Test fun restoreDoesNotResendAfterSuccessfulTransportCannotDecodeOrValidate(): Unit = runBlocking {
        for (invalid in listOf(
            null,
            result.copy(principal = result.principal.copy(authenticationLevel = "STAFF_MFA")),
            result.copy(refreshToken = previous),
        )) {
            val store = Store(previous, instance)
            var requests = 0
            val api = object : Api() {
                override suspend fun refresh(body: AndroidSessionRequest): Envelope<NativeSessionDto> {
                    requests++
                    assertNull(store.saved)
                    return Envelope(invalid ?: throw SerializationException("Synthetic response cannot be decoded"))
                }
            }
            val repo = NativeAuthRepository(api, store, { 10L })
            assertThrows(NativeReauthenticationRequired::class.java) { runBlocking { repo.restoreAccount() } }
            assertNull(store.saved)
            assertNull(repo.restoreAccount())
            assertNull(NativeAuthRepository(api, store, { 10L }).restoreAccount())
            assertEquals(1, requests)
        }
    }

    @Test fun restoreDoesNotResendAfterSuccessCannotBeStored(): Unit = runBlocking {
        val store = Store(previous, instance).apply {
            saveFailure = java.net.ConnectException("Synthetic storage failure")
        }
        var requests = 0
        val api = object : Api() {
            override suspend fun refresh(body: AndroidSessionRequest): Envelope<NativeSessionDto> {
                requests++
                assertNull(store.saved)
                return Envelope(result)
            }
        }
        val repo = NativeAuthRepository(api, store, { 10L })
        assertThrows(NativeReauthenticationRequired::class.java) { runBlocking { repo.restoreAccount() } }
        assertNull(store.saved)
        store.saveFailure = null
        assertNull(repo.restoreAccount())
        assertNull(NativeAuthRepository(api, store, { 10L }).restoreAccount())
        assertEquals(1, requests)
    }

    @Test fun localRemoveFailureMustNotDispatchRotation(): Unit = runBlocking {
        val store = Store(previous, instance).apply { removeFailure = IOException("Synthetic removal failure") }
        var requests = 0
        val api = object : Api() {
            override suspend fun refresh(body: AndroidSessionRequest): Envelope<NativeSessionDto> {
                requests++
                assertEquals(AndroidSessionRequest(previous, instance), body)
                assertNull(store.saved)
                return Envelope(result)
            }
        }
        val repo = NativeAuthRepository(api, store, { 10L })
        assertThrows(IOException::class.java) { runBlocking { repo.authorizedHeaderOrNull() } }
        assertEquals(previous, store.saved)
        assertEquals(0, requests)
        store.removeFailure = null
        assertEquals("Bearer bearer-only", repo.authorizedHeaderOrNull())
        assertEquals(next, store.saved)
        assertEquals(1, requests)
    }

    @Test fun serverExpiryAndRevocationRemainAuthoritative(): Unit = runBlocking {
        val store = Store(previous, instance)
        var requests = 0
        var now = 100L
        val api = object : Api() {
            override suspend fun refresh(body: AndroidSessionRequest): Envelope<NativeSessionDto> {
                if (++requests == 1) return Envelope(result.copy(expiresInSeconds = 8))
                assertEquals(AndroidSessionRequest(next, instance), body)
                throw HttpException(Response.error<NativeSessionDto>(401, "".toResponseBody()))
            }
        }
        val repo = NativeAuthRepository(api, store, { now })
        assertEquals("Bearer bearer-only", repo.authorizedHeaderOrNull())
        now += 2_999L
        assertEquals("Bearer bearer-only", repo.authorizedHeaderOrNull())
        assertEquals(1, requests)
        now += 1L
        assertNull(repo.restoreAccount())
        assertNull(store.saved)
        assertNull(NativeAuthRepository(api, store, { now }).restoreAccount())
        assertEquals(2, requests)
    }

    @Test fun failedReplacementAccountReadNeverInstallsItsBearerOrLeaksToOldOwner(): Unit = runBlocking {
        val accountA = "commerce-account-a"
        val accountB = "commerce-account-b"
        val principalA = "authenticated-user-a"
        val principalB = "authenticated-user-b"
        val sessionA = result.copy(accessToken = "bearer-a", refreshToken = previous,
            principal = result.principal.copy(userId = principalA))
        val sessionB = result.copy(accessToken = "bearer-b",
            principal = result.principal.copy(userId = principalB))
        val started = CompletableDeferred<Unit>()
        val finish = CompletableDeferred<Unit>()
        val store = Store(null, instance)
        var nextSession = sessionA
        var failRead = false
        val api = object : Api() {
            override suspend fun verifyOtp(body: AndroidOtpVerify) = Envelope(nextSession)
            override suspend fun account(authorization: String): Envelope<CustomerAccountData> {
                if (authorization == "Bearer bearer-b" && failRead) {
                    assertNull(store.saved)
                    started.complete(Unit)
                    finish.await()
                    throw IOException("Synthetic account read failure")
                }
                val id = if (authorization == "Bearer bearer-a") accountA else accountB
                return Envelope(CustomerAccountData(CustomerAccountDto(id, "+989000000001", version = 1)))
            }
        }
        val repo = NativeAuthRepository(api, store, { 10L })
        assertEquals(accountA, repo.verifyOtp("challenge-a", "001122").id)
        assertEquals("Bearer bearer-a", repo.authorizedHeaderForAccountOrNull(accountA))
        assertNull(repo.authorizedHeaderForAccountOrNull(principalA))
        nextSession = sessionB
        failRead = true
        val verification = async { runCatching { repo.verifyOtp("challenge-b", "001122") } }
        started.await()
        val staleRead = async { repo.authorizedHeaderForAccountOrNull(accountA) }
        finish.complete(Unit)
        assertTrue(verification.await().exceptionOrNull() is IOException)
        assertNull(staleRead.await())
        assertNull(repo.authorizedHeaderOrNull())
        assertNull(repo.authorizedHeaderForAccountOrNull(accountB))
        assertNull(store.saved)
        failRead = false
        assertEquals(accountB, repo.verifyOtp("challenge-b", "001122").id)
        assertNull(repo.authorizedHeaderForAccountOrNull(accountA))
        assertEquals("Bearer bearer-b", repo.authorizedHeaderForAccountOrNull(accountB))
    }

    @Test fun boundCustomerCanRenewSamePrincipalButCannotRotateToAnother(): Unit = runBlocking {
        val account = "commerce-account"
        val initial = result.copy(accessToken = "initial", refreshToken = previous, expiresInSeconds = 6)
        var renewal = result.copy(accessToken = "renewed", expiresInSeconds = 6)
        var now = 0L
        var refreshes = 0
        val store = Store(null, instance)
        val api = object : Api() {
            override suspend fun verifyOtp(body: AndroidOtpVerify) = Envelope(initial)
            override suspend fun account(authorization: String) =
                Envelope(CustomerAccountData(CustomerAccountDto(account, "+989000000001", version = 1)))
            override suspend fun refresh(body: AndroidSessionRequest): Envelope<NativeSessionDto> {
                refreshes++
                return Envelope(renewal)
            }
        }
        val repo = NativeAuthRepository(api, store, { now })
        assertEquals(account, repo.verifyOtp("challenge", "001122").id)
        assertNull(repo.authorizedHeaderForAccountOrNull(result.principal.userId))
        now = 1000
        assertEquals("Bearer renewed", repo.authorizedHeaderForAccountOrNull(account))
        assertEquals(1, refreshes)
        now = 2000
        renewal = result.copy(accessToken = "other", refreshToken = "d".repeat(43),
            principal = result.principal.copy(userId = "different-user"))
        assertThrows(NativeReauthenticationRequired::class.java) {
            runBlocking { repo.authorizedHeaderForAccountOrNull(account) }
        }
        assertNull(store.saved)
        assertNull(repo.authorizedHeaderOrNull())
        assertNull(repo.authorizedHeaderForAccountOrNull(account))
        assertEquals(2, refreshes)
    }

    @Test fun restorationBindsCustomerOnlyAfterVerifiedReadAndLogoutClearsBinding(): Unit = runBlocking {
        val account = "commerce-account"
        val store = Store(previous, instance)
        val api = object : Api() {
            override suspend fun refresh(body: AndroidSessionRequest) = Envelope(result)
            override suspend fun account(authorization: String) =
                Envelope(CustomerAccountData(CustomerAccountDto(account, "+989000000001", version = 1)))
            override suspend fun logout(body: AndroidSessionRequest) = Envelope(EmptyData())
        }
        val repo = NativeAuthRepository(api, store, { 10L })
        assertNull(repo.authorizedHeaderForAccountOrNull(account))
        assertEquals(account, repo.restoreAccount()?.id)
        assertEquals("Bearer bearer-only", repo.authorizedHeaderForAccountOrNull(account))
        assertTrue(repo.logout())
        assertNull(repo.authorizedHeaderForAccountOrNull(account))
        assertNull(store.saved)
    }

    @Test fun marksOnlyTheExactNativeRefreshRequestAsOneShot() {
        val base = "https://fixture.example/api/v1/".toHttpUrl()
        val refresh = checkNotNull(base.resolve("auth/native/refresh"))
        val jsonBody = "{}".toRequestBody("application/json".toMediaType())
        val request = Request.Builder().url(refresh).post(jsonBody).build()
        val marked = checkNotNull(oneShotNativeRefresh(request, refresh).body)
        assertTrue(marked.isOneShot())
        assertEquals(jsonBody.contentType(), marked.contentType())
        assertEquals(jsonBody.contentLength(), marked.contentLength())
        val bytes = Buffer()
        marked.writeTo(bytes)
        assertEquals("{}", bytes.readUtf8())
        val unrelated = request.newBuilder().url(checkNotNull(base.resolve("auth/native/logout"))).build()
        assertSame(unrelated, oneShotNativeRefresh(unrelated, refresh))
        assertFalse(checkNotNull(unrelated.body).isOneShot())
    }
}
