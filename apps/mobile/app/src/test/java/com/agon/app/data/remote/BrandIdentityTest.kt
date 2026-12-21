package com.agon.app.data.remote

import com.agon.app.BuildConfig
import java.io.File
import java.security.MessageDigest
import org.junit.Assert.*
import org.junit.Test

class BrandIdentityTest {
    @Test fun originalAssetsAndReservedMyketIdentityArePreserved() {
        val res = File("src/main/res")
        fun digest(name: String) = MessageDigest.getInstance("SHA-256")
            .digest(res.resolve("drawable-nodpi/$name").readBytes()).joinToString("") { "%02x".format(it.toInt() and 255) }
        assertEquals("bbfdfb081e97c9b3726598fbd85fb3eee9695add19ebd595136d12808bab0da2",
            digest("iraniyaragh_mark.png"))
        assertEquals("a7779148f21d72b94158e2dc9e91198ab292cfef2ed4ecead818b5d314662078",
            digest("iraniyaragh_wordmark.webp"))
        assertTrue(res.resolve("values/strings.xml").readText().contains(">ایرانی یراق<"))
        assertEquals("com.iraniyaragh.app", BuildConfig.APPLICATION_ID.removeSuffix(".debug"))
        assertTrue(File("build.gradle.kts").readText().contains("applicationId = \"com.iraniyaragh.app\""))
        assertTrue(File("../settings.gradle.kts").readText().contains("rootProject.name = \"iraniyaragh.com\""))
        val launcher = res.walkTopDown().filter { it.isFile && it.nameWithoutExtension == "ic_launcher" }
            .map { it.relativeTo(res).invariantSeparatorsPath }.toSet()
        assertEquals(setOf("mipmap-anydpi/ic_launcher.xml", "mipmap-anydpi-v26/ic_launcher.xml"), launcher)
        assertTrue(res.resolve("drawable/iraniyaragh_launch.xml").readText().contains("@drawable/iraniyaragh_mark"))
        assertTrue(res.resolve("values-v31/themes.xml").readText().contains("@mipmap/ic_launcher"))
        for (dir in listOf("mipmap-anydpi", "mipmap-anydpi-v26")) {
            assertTrue(res.resolve("$dir/ic_launcher.xml").readText().contains("@drawable/iraniyaragh_mark"))
        }
    }
}
