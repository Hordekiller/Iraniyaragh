package com.agon.app.data.remote

import android.content.Context
import android.os.SystemClock
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import java.io.IOException
import java.security.KeyStore
import java.security.SecureRandom
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable
import retrofit2.HttpException
import retrofit2.http.Body
import retrofit2.http.GET
import retrofit2.http.Header
import retrofit2.http.POST
import retrofit2.http.PUT

const val ANDROID_OTP_CLIENT = "CUSTOMER_NATIVE_ANDROID"
internal val OPAQUE_NATIVE_CREDENTIAL = Regex("[A-Za-z0-9_-]{43}")

@Serializable
data class AndroidOtpRequest(val mobile: String, val client: String, val instanceId: String)

@Serializable
data class AndroidOtpVerify(val challengeId: String, val code: String, val client: String, val instanceId: String)

@Serializable
data class AndroidSessionRequest(val refreshToken: String, val instanceId: String)

@Serializable
data class OtpChallengeDto(
    val challengeId: String,
    val expiresInSeconds: Int,
    val resendAfterSeconds: Int,
    val deliveryStatus: String? = null,
)

@Serializable
data class NativePrincipalDto(val userId: String, val authenticationLevel: String, val permissions: List<String>)

@Serializable
data class NativeSessionDto(
    val accessToken: String,
    val tokenType: String,
    val expiresInSeconds: Int,
    val refreshToken: String,
    val refreshExpiresAt: String,
    val principal: NativePrincipalDto,
)

@Serializable
data class CustomerAccountData(val account: CustomerAccountDto)

@Serializable
data class CustomerAccountDto(
    val id: String,
    val mobile: String,
    val firstName: String? = null,
    val lastName: String? = null,
    val version: Int,
    val addresses: List<CustomerAddressDto> = emptyList(),
)

@Serializable
data class CustomerAddressDto(
    val id: String,
    val label: String,
    val receiverName: String,
    val mobile: String,
    val provinceCode: String,
    val city: String,
    val addressLine: String,
    val postalCode: String? = null,
    val isDefault: Boolean = false,
)

@Serializable class EmptyData

interface NativeAuthApi {
    @POST("auth/customer/otp/request")
    suspend fun requestOtp(@Body body: AndroidOtpRequest): Envelope<OtpChallengeDto>

    @POST("auth/customer/otp/verify")
    suspend fun verifyOtp(@Body body: AndroidOtpVerify): Envelope<NativeSessionDto>

    @POST("auth/native/refresh")
    suspend fun refresh(@Body body: AndroidSessionRequest): Envelope<NativeSessionDto>

    @POST("auth/native/logout")
    suspend fun logout(@Body body: AndroidSessionRequest): Envelope<EmptyData>

    @GET("customers/me")
    suspend fun account(@Header("Authorization") authorization: String): Envelope<CustomerAccountData>

    @PUT("customers/me")
    suspend fun initializeAccount(@Header("Authorization") authorization: String, @Body body: EmptyData): Envelope<CustomerAccountData>
}

internal fun assertCustomerSession(session: NativeSessionDto): NativeSessionDto = session.also {
    require(it.tokenType == "Bearer" && it.accessToken.isNotBlank() && it.accessToken.length <= 4096 &&
        it.expiresInSeconds in 1..600 && OPAQUE_NATIVE_CREDENTIAL.matches(it.refreshToken) &&
        it.refreshExpiresAt.isNotBlank() && it.principal.userId.isNotBlank() &&
        it.principal.authenticationLevel == "CUSTOMER_OTP" && it.principal.permissions.isEmpty())
}

internal fun normalizeCustomerMobile(value: String): String? {
    val digits = value.trim().map { c ->
        when (c) {
            in '۰'..'۹' -> '0' + (c - '۰')
            in '٠'..'٩' -> '0' + (c - '٠')
            else -> c
        }
    }.joinToString("")
    return when {
        Regex("09[0-9]{9}").matches(digits) -> "+98" + digits.drop(1)
        Regex("\\+989[0-9]{9}").matches(digits) -> digits
        else -> null
    }
}

interface NativeCredentialStore {
    suspend fun instanceId(): String
    suspend fun refreshToken(): String?
    suspend fun saveRefreshToken(token: String)
    suspend fun clearRefreshToken()
}

/** Stores only ciphertext plus the public app-instance identifier. Access and OTP remain in memory. */
class AndroidNativeCredentialStore(context: Context) : NativeCredentialStore {
    private val preferences = context.applicationContext.getSharedPreferences("android_customer_auth", Context.MODE_PRIVATE)
    private val keyAlias = "com.agon.app.customer.session.v1"
    private val aead = "AES/GCM/NoPadding"
    private val b64 = Base64.URL_SAFE or Base64.NO_WRAP or Base64.NO_PADDING

    private fun key(createIfMissing: Boolean): SecretKey? {
        val store = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        val existing = store.getKey(keyAlias, null) as? SecretKey
        if (existing != null || !createIfMissing) return existing
        return KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore").apply {
            init(KeyGenParameterSpec.Builder(keyAlias, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .build())
        }.generateKey()
    }

    override suspend fun instanceId(): String = withContext(Dispatchers.IO) {
        val existing = preferences.getString("instance", null)?.takeIf(OPAQUE_NATIVE_CREDENTIAL::matches)
        existing ?: Base64.encodeToString(ByteArray(32).also(SecureRandom()::nextBytes), b64).also { value ->
            check(preferences.edit().putString("instance", value).remove("refresh").commit())
        }
    }

    override suspend fun refreshToken(): String? = withContext(Dispatchers.IO) {
        val payload = preferences.getString("refresh", null) ?: return@withContext null
        try {
            val parts = payload.split(':')
            require(parts.size == 2)
            val secret = checkNotNull(key(createIfMissing = false))
            val cipher = Cipher.getInstance(aead).apply {
                init(Cipher.DECRYPT_MODE, secret, GCMParameterSpec(128, Base64.decode(parts[0], b64)))
            }
            cipher.doFinal(Base64.decode(parts[1], b64)).decodeToString().also { require(OPAQUE_NATIVE_CREDENTIAL.matches(it)) }
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
            check(preferences.edit().remove("refresh").commit())
            null
        }
    }

    override suspend fun saveRefreshToken(token: String) = withContext(Dispatchers.IO) {
        require(OPAQUE_NATIVE_CREDENTIAL.matches(token))
        val secret = checkNotNull(key(createIfMissing = true))
        val cipher = Cipher.getInstance(aead).apply { init(Cipher.ENCRYPT_MODE, secret) }
        val value = Base64.encodeToString(cipher.iv, b64) + ":" +
            Base64.encodeToString(cipher.doFinal(token.encodeToByteArray()), b64)
        check(preferences.edit().putString("refresh", value).commit())
    }

    override suspend fun clearRefreshToken() = withContext(Dispatchers.IO) {
        check(preferences.edit().remove("refresh").commit())
    }
}

/** Rotation could have happened. The app must ask for OTP, not retry this credential. */
internal class NativeReauthenticationRequired : IOException("Native session must be reauthenticated.")

class NativeAuthRepository(
    private val api: NativeAuthApi,
    private val store: NativeCredentialStore,
    private val clockMillis: () -> Long = SystemClock::elapsedRealtime,
) {
    private companion object {
        // Multiple activity instances can use the same app-private credential store.
        val sessionMutex = Mutex()
    }
    private var access: String? = null
    private var accessValidUntil = 0L
    private var uncertainRefresh = false

    suspend fun requestOtp(input: String): OtpChallengeDto = sessionMutex.withLock {
        val mobile = requireNotNull(normalizeCustomerMobile(input))
        api.requestOtp(AndroidOtpRequest(mobile, ANDROID_OTP_CLIENT, store.instanceId())).data.also {
            require(it.challengeId.isNotBlank() && it.expiresInSeconds > 0 && it.resendAfterSeconds >= 0)
        }
    }

    suspend fun verifyOtp(challengeId: String, code: String): CustomerAccountDto = sessionMutex.withLock {
        require(Regex("[0-9]{6}").matches(code))
        install(api.verifyOtp(AndroidOtpVerify(challengeId, code, ANDROID_OTP_CLIENT, store.instanceId())).data)
        val bearer = "Bearer " + checkNotNull(access)
        try {
            api.account(bearer).data.account
        } catch (e: HttpException) {
            if (e.code() != 404) throw e
            api.initializeAccount(bearer, EmptyData()).data.account
        }
    }

    suspend fun restoreAccount(): CustomerAccountDto? {
        val bearer = authorizedHeaderOrNull() ?: return null
        return api.account(bearer).data.account
    }

    suspend fun authorizedHeaderOrNull(): String? = sessionMutex.withLock {
        val existing = access
        if (existing != null && clockMillis() < accessValidUntil) return@withLock "Bearer " + existing
        if (uncertainRefresh) return@withLock null
        val refresh = store.refreshToken() ?: return@withLock null
        val binding = store.instanceId()
        access = null
        accessValidUntil = 0L
        // Persist the removal before dispatch. If the process dies after this
        // point, do not resurrect a token the server may already have rotated.
        // Failure to remove it prevents the request entirely.
        store.clearRefreshToken()
        val renewed = try {
            api.refresh(AndroidSessionRequest(refresh, binding)).data
        } catch (e: HttpException) {
            if (e.code() == 401) return@withLock null
            requireReauthentication()
        } catch (e: CancellationException) {
            uncertainRefresh = true
            throw e
        } catch (e: IOException) {
            // The refresh HTTP request is one-shot and its client cannot
            // redirect or retry connections. Only pre-connection IO can
            // restore the locally removed token. This catch excludes writes
            // and validations performed after a successful response.
            if (e !is java.net.UnknownHostException && e !is java.net.ConnectException &&
                e !is java.net.NoRouteToHostException) requireReauthentication()
            try {
                withContext(NonCancellable) { store.saveRefreshToken(refresh) }
            } catch (e: CancellationException) {
                // A proven unsent token may already be safely restored.
                throw e
            } catch (_: Exception) {
                requireReauthentication()
            }
            throw e
        } catch (_: Exception) {
            // E.g. a successful HTTP response could not be decoded.
            requireReauthentication()
        }
        try {
            install(renewed, previousRefresh = refresh)
        } catch (e: CancellationException) {
            uncertainRefresh = true
            throw e
        } catch (_: Exception) {
            // No bearer is installed until the distinct replacement is stored.
            requireReauthentication()
        }
        "Bearer " + checkNotNull(access)
    }

    suspend fun logout(): Boolean = sessionMutex.withLock {
        val old = store.refreshToken()
        val binding = if (old == null) null else store.instanceId()
        clear()
        if (old == null || binding == null) return@withLock true
        try {
            api.logout(AndroidSessionRequest(old, binding))
            true
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
            false
        }
    }

    private fun requireReauthentication(): Nothing {
        uncertainRefresh = true
        // Do not leak or log the transport/decoder error.
        throw NativeReauthenticationRequired()
    }

    private suspend fun clear() {
        access = null
        accessValidUntil = 0
        uncertainRefresh = false
        store.clearRefreshToken()
    }

    private suspend fun install(raw: NativeSessionDto, previousRefresh: String? = null) {
        val session = assertCustomerSession(raw)
        require(session.refreshToken != previousRefresh) { "Invalid native renewal response." }
        store.saveRefreshToken(session.refreshToken)
        access = session.accessToken
        accessValidUntil = clockMillis() + (session.expiresInSeconds * 1000L - 5000L).coerceAtLeast(0L)
        uncertainRefresh = false
    }
}
