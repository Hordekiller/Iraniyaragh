package com.agon.app.viewmodel

import com.agon.app.data.remote.MerchantPayment
import com.agon.app.data.remote.NATIVE_ORDER_ID
import com.agon.app.data.remote.paymentReturnOrderId

/** Keep one navigation hint outside the order list. No authority, URL or payment result is saved. */
internal class PendingPaymentReturn {
    var orderId: String? = null
        private set

    fun launched(payment: MerchantPayment) { orderId = payment.orderId }

    fun created(restoring: Boolean, savedOrder: String?, launchLink: String?) {
        // Android may recreate the activity with the original launch intent after another checkout.
        orderId = if (restoring) savedOrder?.takeIf(NATIVE_ORDER_ID::matches) else paymentReturnOrderId(launchLink)
    }

    fun newLink(link: String?) {
        // A stale tab cannot replace the order of an active checkout.
        if (orderId == null) orderId = paymentReturnOrderId(link)
    }

    fun take(): String? = orderId.also { orderId = null }
}
