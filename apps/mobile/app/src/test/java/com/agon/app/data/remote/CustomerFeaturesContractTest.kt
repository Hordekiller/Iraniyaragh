package com.agon.app.data.remote

import org.junit.Assert.*
import org.junit.Test

class CustomerFeaturesContractTest {
    private val customer = CustomerAccountDto("owner", "mobile", version = 5, addresses = listOf(
        CustomerAddressDto("private-a", "الف", "الف", "not-a-number", "IR", "تهران", "خیابان الف", null, true),
        CustomerAddressDto("private-b", "ب", "ب", "not-a-number", "IR", "تهران", "خیابان ب")))
    private val input = SavedAddressInput("خانه", "گیرنده", "not-a-number", "IR", "تهران", "کوچه", null, false)
    private val notice = Notice("o", "ORDER", "خرید", "سفارش", null, false, "2026-01-01")

    @Test fun replacingOneAddressPreservesUntouchedDataAndSingleDefaultWithoutLeakingIdentity() {
        val edited = customer.replaceAddress("private-a",input)
        assertEquals(5,edited.expectedVersion)
        assertEquals(2,edited.addresses.size)
        assertTrue(edited.addresses.first().isDefault)
        assertEquals("خیابان ب",edited.addresses.last().addressLine)
        val wire = NetworkModule.json.encodeToString(AddressBook.serializer(),edited)
        assertTrue(wire.contains("\"isDefault\":false"))
        assertTrue(wire.contains("\"expectedVersion\":5"))
        listOf("private-a","private-b","owner","status","customerId").forEach { assertFalse(wire.contains(it)) }
        val fresh = customer.replaceAddress(null,input.copy(isDefault = true))
        assertEquals(listOf(false,false,true),fresh.addresses.map { it.isDefault })
        assertTrue(customer.copy(addresses = emptyList()).replaceAddress(null,input).addresses.single().isDefault)
    }
    @Test fun staleOrOverfullAddressBookCannotDropAnotherAddress() {
        assertTrue(runCatching { customer.replaceAddress("not-in-snapshot",input) }.isFailure)
        val full = customer.copy(addresses = List(20) { customer.addresses.first().copy(id = "$it", isDefault = it == 0) })
        assertTrue(runCatching { full.replaceAddress(null,input) }.isFailure)
        assertTrue(runCatching { customer.replaceAddress(null,input.copy(addressLine="a".repeat(401))) }.isFailure)
        val wire = NetworkModule.json.encodeToString(NameChange.serializer(),NameChange(5,"نام","خانواده"))
        assertFalse(wire.contains("mobile"))
        assertFalse(wire.contains("owner"))
    }
    @Test fun deletingDefaultRequiresAChosenReplacementAndAllowsTheLastAddressToBeRemoved() {
        assertTrue(runCatching { customer.removeAddress("private-a") }.isFailure)
        val updated = customer.removeAddress("private-a", "private-b")
        assertEquals("ب", updated.addresses.single().label)
        assertTrue(updated.addresses.single().isDefault)
        assertTrue(customer.copy(addresses = listOf(customer.addresses.first())).removeAddress("private-a").addresses.isEmpty())
        assertTrue(customer.removeAddress("private-b").addresses.single().isDefault)
    }

    @Test fun marketingConsentUsesCurrentServerGenerationsAndAllowsWithdrawalWhenUnavailable() {
        val sms = NewsletterPreference(available = true, verified = true, enabled = false, generation = 4)
        val preferences = NewsletterPreferences("policy", NewsletterChannels(sms))
        val optIn = requireNotNull(preferences.smsChange(true))
        val wire = NetworkModule.json.encodeToString(NewsletterConsent.serializer(), optIn)
        assertTrue(wire.contains("SMS"))
        assertEquals(4, optIn.expectedGeneration)
        assertNull(preferences.copy(channels = NewsletterChannels(sms.copy(verified = false))).smsChange(true))
        val member = preferences.copy(channels = NewsletterChannels(sms.copy(enabled = true)))
        val review = ReviewInvitationPreference("review-policy", true, false, 4, 7)
        assertNull(preferences.copy(reviewInvitations = review).reviewChange(true))
        assertNull(member.copy(reviewInvitations = review.copy(newsletterGeneration = 3)).reviewChange(true))
        assertEquals(7, member.copy(reviewInvitations = review).reviewChange(true)?.expectedGeneration)
        val unavailable = member.copy(channels = NewsletterChannels(sms.copy(enabled = true, available = false)))
        assertEquals(false, unavailable.smsChange(false)?.enabled)
        assertNull(unavailable.smsChange(false)?.expectedGeneration)
    }

    @Test fun onlyCustomerRoutesCanBeOpenedFromInbox() {
        assertEquals("order_detail/Ab_12", notice.copy(href = "/orders/Ab_12").internalRoute())
        assertEquals("cart",notice.copy(href="/cart").internalRoute())
        listOf("https://example.com","/orders/../admin","/orders/x?next=abc",
            "/orders/a%2Fb","order_detail/A","/orders/","/orders/X#1","/admin/","/orders/X/x").forEach {
            assertNull(notice.copy(href=it).internalRoute())
        }
    }
    @Test fun purchaseEligibilityAndModerationAreServerControlled() {
        val mine = Mine("r",4.0,body="توضیحات خرید",status="PENDING",version=8)
        assertFalse(ReviewAccess(false,"NOT_PURCHASED").writable)
        assertFalse(ReviewAccess(true,"NOT_PURCHASED").writable)
        assertTrue(ReviewAccess(true,"ELIGIBLE").writable)
        assertTrue(ReviewAccess(false,"ALREADY_REVIEWED",mine).writable)
        assertFalse(ReviewAccess(false,"ALREADY_REVIEWED",mine.copy(status="HIDDEN")).writable)
        assertFalse(ReviewAccess(false,"ALREADY_REVIEWED",mine.copy(id="../secret")).writable)
        assertFalse(ReviewAccess(false,"ALREADY_REVIEWED",mine.copy(version=0)).writable)
    }
    @Test fun reviewShapeRespectsCreateUpdateAndBounds() {
        val review = ReviewWrite(4.5,null,"سفارش دریافت شد",null)
        val wire = NetworkModule.json.encodeToString(ReviewWrite.serializer(),review)
        assertFalse(wire.contains("expectedVersion"))
        assertFalse(wire.contains("status"))
        assertTrue(NetworkModule.json.encodeToString(ReviewWrite.serializer(),review.copy(expectedVersion=4))
            .contains("\"expectedVersion\":4"))
        listOf(0.0, 5.1, 4.23, Double.NaN).forEach { assertTrue(runCatching { review.copy(rating=it) }.isFailure) }
        assertTrue(runCatching { review.copy(body="کوتاه") }.isFailure)
        assertTrue(runCatching { review.copy(title="x".repeat(101)) }.isFailure)
        assertTrue(runCatching { review.copy(body="x".repeat(2001)) }.isFailure)
    }
    @Test fun wishlistSendsAnExplicitFalseAndSlugNotGuessedProductId() {
        val wire = NetworkModule.json.encodeToString(ChangeWish.serializer(),ChangeWish("پایه-کابینت",false))
        assertTrue(wire.contains("\"enabled\":false"))
        assertTrue(wire.contains("\"slug\":\"پایه-کابینت\""))
        listOf("","x/y","x?y","../admin").forEach { assertTrue(runCatching { ChangeWish(it,true) }.isFailure) }
    }
}
