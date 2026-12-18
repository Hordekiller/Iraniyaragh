package com.agon.app.data.remote

import java.io.File
import javax.xml.parsers.DocumentBuilderFactory
import org.junit.Assert.*
import org.junit.Test
import org.w3c.dom.Element

class PaymentManifestTest {
    @Test fun migrationAndCloudBackupsExcludeSessionAndPaymentState() {
        val factory = DocumentBuilderFactory.newInstance().apply {
            isNamespaceAware = true
            setFeature("http://apache.org/xml/features/disallow-doctype-decl", true)
        }
        val manifest = factory.newDocumentBuilder().parse(File("src/main/AndroidManifest.xml"))
        val application = manifest.getElementsByTagName("application").item(0) as Element
        val namespace = "http://schemas.android.com/apk/res/android"
        assertEquals("false",application.getAttributeNS(namespace,"fullBackupContent"))
        assertEquals("@xml/device_data_exclusions", application.getAttributeNS(namespace,"dataExtractionRules"))
        val source = factory.newDocumentBuilder().parse(File("src/main/res/xml/device_data_exclusions.xml"))
        for (mode in listOf("device-transfer","cloud-backup")) {
            val section = source.getElementsByTagName(mode).item(0) as Element
            val exclusions = section.getElementsByTagName("exclude")
            val domains = List(exclusions.length) {
                val row = exclusions.item(it) as Element
                assertEquals(".",row.getAttribute("path"))
                row.getAttribute("domain")
            }
            assertTrue(domains.containsAll(listOf("root","file","database","sharedpref","external","device_sharedpref")))
        }
    }

    @Test fun exactPublicHttpsReturnIsRegisteredAndMatchesTheStrictParser() {
        val manifest = File("src/main/AndroidManifest.xml")
        val document = DocumentBuilderFactory.newInstance().apply {
            isNamespaceAware = true
            setFeature("http://apache.org/xml/features/disallow-doctype-decl", true)
        }.newDocumentBuilder().parse(manifest)
        fun Element.android(key: String) = getAttributeNS("http://schemas.android.com/apk/res/android", key)
        fun Element.elements(tag: String) = getElementsByTagName(tag).let { list ->
            List(list.length) { list.item(it) as Element }
        }
        val app = document.documentElement.elements("application").single()
        assertEquals("false", app.android("allowBackup"))
        assertEquals("false", app.android("usesCleartextTraffic"))
        val activity = app.elements("activity").single { it.android("name") == ".MainActivity" }
        val view = activity.elements("intent-filter").single {
            it.elements("action").any { a -> a.android("name") == "android.intent.action.VIEW" }
        }
        assertEquals("true", view.android("autoVerify"))
        val categories = view.elements("category").map { it.android("name") }
        assertTrue(categories.containsAll(listOf("android.intent.category.DEFAULT", "android.intent.category.BROWSABLE")))
        val data = view.elements("data").single()
        val path = data.android("scheme") + "://" + data.android("host") + data.android("path")
        assertEquals("https://iraniyaragh.com/app/payment-return", path)
        assertEquals("order-1", paymentReturnOrderId("$path?order=order-1"))
        assertEquals("$path?order=order-1", paymentReturnHref("order-1"))
        assertEquals("order-2", paymentReturnOrderId(paymentReturnHref("order-2")))
        assertNull(paymentReturnOrderId("$path?order=order-1&paid=true"))
        listOf("pathPattern","pathPrefix","pathAdvancedPattern","port").forEach { assertEquals("",data.android(it)) }
    }
}
