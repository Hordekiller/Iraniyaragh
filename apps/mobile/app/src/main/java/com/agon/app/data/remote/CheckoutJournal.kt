package com.agon.app.data.remote

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import java.security.KeyStore
import java.security.MessageDigest
import java.util.UUID
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable

@Serializable internal data class JournaledCheckout(val attempt: NativeCheckoutAttempt, val createdAt: Long)
@Serializable internal data class JournaledPayment(val key: String, val attemptCount: Int, val retryOfFailed: Boolean)

/** One unacknowledged checkout per customer. A crash cannot create a new UUID for the same uncertain purchase. */
internal class CheckoutJournal(context: Context) {
    private val pref = context.applicationContext.getSharedPreferences("native_checkout_journal", Context.MODE_PRIVATE)
    private val alias = "com.agon.app.checkout.journal.v1"
    private val b64 = Base64.NO_WRAP or Base64.NO_PADDING or Base64.URL_SAFE

    private fun name(owner: String, kind: String) = kind + ":" +
        MessageDigest.getInstance("SHA-256").digest(owner.encodeToByteArray()).joinToString("") { "%02x".format(it.toInt() and 0xff) }

    private fun key(): SecretKey {
        val keys = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        val old = keys.getKey(alias, null) as? SecretKey
        return old ?: KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore").apply {
            init(KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256).build())
        }.generateKey()
    }

    suspend fun pending(owner: String): JournaledCheckout? = withContext(Dispatchers.IO) {
        val storageKey = name(owner, "order")
        val stored = pref.getString(storageKey, null) ?: return@withContext null
        val (iv, payload) = stored.split(':', limit = 2)
        val aes = Cipher.getInstance("AES/GCM/NoPadding").apply {
            init(Cipher.DECRYPT_MODE, key(), GCMParameterSpec(128, Base64.decode(iv, b64)))
            updateAAD(storageKey.encodeToByteArray())
        }
        val clear = aes.doFinal(Base64.decode(payload, b64))
        try { NetworkModule.json.decodeFromString<JournaledCheckout>(clear.decodeToString()) }
        finally { clear.fill(0) }
    }

    suspend fun record(owner: String, candidate: JournaledCheckout) = withContext(Dispatchers.IO) {
        val storageKey = name(owner, "order")
        check(!pref.contains(storageKey))
        val aes = Cipher.getInstance("AES/GCM/NoPadding").apply {
            init(Cipher.ENCRYPT_MODE, key())
            updateAAD(storageKey.encodeToByteArray())
        }
        val plaintext = NetworkModule.json.encodeToString(JournaledCheckout.serializer(), candidate).encodeToByteArray()
        try {
            val encoded = Base64.encodeToString(aes.iv, b64) + ":" +
                Base64.encodeToString(aes.doFinal(plaintext), b64)
            check(pref.edit().putString(storageKey, encoded).commit())
        } finally { plaintext.fill(0) }
    }

    suspend fun resolve(owner: String) = withContext(Dispatchers.IO) {
        check(pref.edit().remove(name(owner, "order")).commit())
    }

    /** An unreachable/ambiguous provider response never rotates a payment key. Only a later authoritative failed attempt can. */
    suspend fun paymentKey(orderId: String, lastStatus: String?, attempts: Int): String? = withContext(Dispatchers.IO) {
        val slot = name(orderId, "payment")
        val previous = pref.getString(slot, null)?.let { NetworkModule.json.decodeFromString<JournaledPayment>(it) }
        val next = choosePaymentKey(previous, lastStatus, attempts) ?: return@withContext null
        if (next != previous) {
            val record = NetworkModule.json.encodeToString(JournaledPayment.serializer(), next)
            check(pref.edit().putString(slot, record).commit())
        }
        next.key
    }
}

internal fun choosePaymentKey(previous: JournaledPayment?, status: String?, attempts: Int,
    create: () -> String = { UUID.randomUUID().toString() }): JournaledPayment? {
    // No new key for a pending attempt: it could settle between the read and POST.
    if (status == "PENDING") return previous?.takeIf { attempts > it.attemptCount }
    val failed = status in setOf("FAILED", "CANCELLED")
    if (attempts < 0 || !failed && status != null || status == null && attempts != 0) return null
    return if (previous == null || failed && attempts > previous.attemptCount)
        JournaledPayment(create(), attempts, retryOfFailed = failed) else previous
}
