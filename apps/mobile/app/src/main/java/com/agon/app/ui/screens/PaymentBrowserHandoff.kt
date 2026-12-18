package com.agon.app.ui.screens

import android.app.PendingIntent
import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.Canvas
import android.net.Uri
import androidx.browser.customtabs.CustomTabsIntent
import androidx.core.content.ContextCompat
import com.agon.app.MainActivity
import com.agon.app.R
import com.agon.app.data.remote.paymentReturnHref

/**
 * The gateway URL has already been checked against the server's signed-in order and the
 * configured HTTPS payment provider. Only the exact known order ID is used for returning.
 */
internal fun launchPaymentBrowser(context: Context, verifiedGatewayUrl: String, orderId: String): Boolean {
    val returnHref = paymentReturnHref(orderId) ?: return false
    val returnToOrder = Intent(Intent.ACTION_VIEW, Uri.parse(returnHref), context, MainActivity::class.java).apply {
        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP)
    }
    // Intent identity includes the order's distinct data URI, not an ignored extra or truncated hash.
    // Immutable prevents a browser fill-in URI from replacing the order; one-shot limits replay.
    val returnAction = PendingIntent.getActivity(
        context, 0, returnToOrder, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_ONE_SHOT,
    )
    val label = context.getString(R.string.payment_browser_return_to_order)
    val builder = CustomTabsIntent.Builder().addMenuItem(label, returnAction)
    ContextCompat.getDrawable(context, R.drawable.ic_payment_browser_return)?.let { icon ->
        val bitmap = Bitmap.createBitmap(icon.intrinsicWidth, icon.intrinsicHeight, Bitmap.Config.ARGB_8888)
        icon.setBounds(0, 0, bitmap.width, bitmap.height)
        icon.draw(Canvas(bitmap))
        builder.setActionButton(bitmap, label, returnAction, true)
    }
    val gateway = Uri.parse(verifiedGatewayUrl)
    return try {
        builder.build().launchUrl(context, gateway)
        true
    } catch (_: ActivityNotFoundException) {
        returnAction.cancel()
        try {
            // If Custom Tabs are unavailable, ordinary browser Back still triggers the existing status recheck.
            context.startActivity(Intent(Intent.ACTION_VIEW, gateway))
            true
        } catch (_: ActivityNotFoundException) {
            false
        }
    }
}
