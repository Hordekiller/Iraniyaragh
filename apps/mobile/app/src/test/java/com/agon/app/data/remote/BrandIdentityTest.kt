package com.agon.app.data.remote

import com.agon.app.BuildConfig
import java.io.DataInputStream
import java.io.File
import java.security.MessageDigest
import org.junit.Assert.*
import org.junit.Test

class BrandIdentityTest {
    private val res = File("src/main/res")
    private fun digest(name: String) = MessageDigest.getInstance("SHA-256")
        .digest(res.resolve("drawable-nodpi/$name").readBytes()).joinToString("") { "%02x".format(it.toInt() and 255) }

    @Test fun originalAssetsAndReservedMyketIdentityArePreserved() {
        assertEquals("bbfdfb081e97c9b3726598fbd85fb3eee9695add19ebd595136d12808bab0da2",
            digest("iraniyaragh_mark.png"))
        assertEquals("a7779148f21d72b94158e2dc9e91198ab292cfef2ed4ecead818b5d314662078",
            digest("iraniyaragh_wordmark.webp"))
        assertTrue(res.resolve("values/strings.xml").readText().contains(">ایرانی یراق<"))
        assertEquals("com.iraniyaragh.app", BuildConfig.APPLICATION_ID.removeSuffix(".debug"))
        assertTrue(File("build.gradle.kts").readText().contains("applicationId = \"com.iraniyaragh.app\""))
        assertTrue(File("../settings.gradle.kts").readText().contains("rootProject.name = \"iraniyaragh.com\""))
    }

    @Test fun launcherUsesTheApprovedSquareArtworkWithinTheAdaptiveSafeCircle() {
        val asset = "iraniyaragh_launcher.png"
        assertEquals("6f83854f92361cb1c75067c3c6da4c54bae88d70bc8b9d67741ea339cbcd8dfa", digest(asset))
        DataInputStream(res.resolve("drawable-nodpi/$asset").inputStream()).use { png ->
            png.readFully(ByteArray(16)) // PNG signature and IHDR header
            assertEquals(512, png.readInt())
            assertEquals(512, png.readInt())
        }
        assertTrue(File("src/main/AndroidManifest.xml").readText().contains("android:icon=\"@mipmap/ic_launcher\""))
        val launcher = res.walkTopDown().filter { it.isFile && it.nameWithoutExtension == "ic_launcher" }
            .map { it.relativeTo(res).invariantSeparatorsPath }.toSet()
        assertEquals(setOf("mipmap-anydpi/ic_launcher.xml", "mipmap-anydpi-v26/ic_launcher.xml"), launcher)
        val legacy = res.resolve("mipmap-anydpi/ic_launcher.xml").readText()
        assertTrue(legacy.contains("android:src=\"@drawable/iraniyaragh_launcher\""))
        val adaptive = res.resolve("mipmap-anydpi-v26/ic_launcher.xml").readText()
        assertTrue(adaptive.contains("@drawable/launcher_background"))
        assertTrue(adaptive.contains("android:drawable=\"@drawable/iraniyaragh_launcher\""))
        val inset = adaptive.substringAfter("android:inset=\"").substringBefore("%").toInt()
        // The silver tips in the pinned PNG lie within 242 px of its centre.
        val layerDp = 108.0 * (1 - 2 * inset / 100.0)
        assertTrue(layerDp >= 66 && layerDp * 242 / 512 <= 33)
    }

    @Test fun startupUsesTheSameArtworkOnBothSidesOfAndroid12() {
        val legacy = res.resolve("drawable/iraniyaragh_launch.xml").readText()
        assertTrue(res.resolve("values/themes.xml").readText().contains("@drawable/iraniyaragh_launch"))
        assertTrue(legacy.contains("android:drawable=\"@drawable/iraniyaragh_launcher\""))
        assertTrue(legacy.contains("android:width=\"96dp\"") && legacy.contains("android:height=\"96dp\""))
        assertTrue(legacy.contains("android:gravity=\"center\""))
        val modern = res.resolve("values-v31/themes.xml").readText()
        assertTrue(modern.contains("@mipmap/ic_launcher"))
        assertTrue(legacy.contains("@color/launcher_blue") && modern.contains("@color/launcher_blue"))
    }
}
