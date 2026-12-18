package com.agon.app.data.remote

import org.junit.Assert.*
import org.junit.Test

class PublicContentContractTest {
    @Test fun onlyFetchesBlogImagesOnStoreOrigin() {
        assertEquals("https://iraniyaragh.com/media/cover.webp", publicBlogImage("/media/cover.webp"))
        assertNull(publicBlogImage("https://iraniyaragh.com.example.org/logo.jpg"))
        assertNull(publicBlogImage("//example.org/pixel"))
        assertNull(publicBlogImage("http://iraniyaragh.com/logo.jpg"))
        assertNull(publicBlogImage("https://other@iraniyaragh.com/logo.jpg"))
    }

    @Test fun categoryInventoryIncludesNestedAndNewCategoriesWithoutDuplicates() {
        val nested = CategoryDto(id = "new", name = "دسته جدید")
        val middle = CategoryDto(id = "middle", children = listOf(nested))
        val root = CategoryDto(id = "root", children = listOf(middle))
        assertEquals(listOf("root", "middle", "new"), flattenPublicCategories(listOf(root, nested)).map { it.id })
    }
}
