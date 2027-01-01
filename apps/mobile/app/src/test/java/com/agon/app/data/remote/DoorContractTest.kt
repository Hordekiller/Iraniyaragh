package com.agon.app.data.remote

import org.junit.Assert.*
import org.junit.Test

class DoorContractTest {
    private val catalog = DoorCatalog(listOf(DoorModel("d","درب","DECOFIX",true,DoorConfiguration(
        listOf(DoorSlot("glass","شیشه",listOf("g"),true)),emptyList()))),listOf(DoorMaterial("g","شیشه",true)))
    private val manufacturing = Manufacturing("BLACK","45","RIGHT","LEFT","STANDARD",emptyList())
    private val item = DoorLine("d",1000,2000,1,listOf(DoorSelection("glass","g")),manufacturing,"")
    private val line = DoorPriceLine(0,DoorReference("d","درب"),listOf(DoorReference("g","شیشه")),1000,2000,1,"4500",manufacturing)
    private val quote = DoorSnapshot("IRR",listOf(line),emptyList(),"4500")

    @Test fun centimetersConvertedExactlyOnceNoClientSidePriceOrSizeMinimum() {
        assertEquals(1000,parseDoorCm("۱۰۰"))
        assertEquals(2000,parseDoorCm("٢٠٠"))
        assertEquals(341,parseDoorCm("۳۴٫۱"))
        assertEquals(1,parseDoorCm("0.1"))
        assertEquals(Int.MAX_VALUE,parseDoorCm("214748364.7"))
        listOf("۰","-1","1.01","214748364.8","۱۲,۵","").forEach { assertNull(parseDoorCm(it)) }
        val payload = NetworkModule.json.encodeToString(DoorInput.serializer(),DoorInput(listOf(item)))
        assertTrue(payload.contains("\"widthMm\":1000"))
        assertTrue(payload.contains("\"heightMm\":2000"))
        assertFalse(payload.contains("price"))
        assertFalse(payload.contains("total"))
    }

    @Test fun selectionsAndManufacturingMustBeSupported() {
        assertNull(catalog.validate(item))
        assertNotNull(catalog.validate(item.copy(selections = emptyList())))
        assertNotNull(catalog.validate(item.copy(quantity = 1001)))
        assertNotNull(catalog.validate(item.copy(manufacturing = manufacturing.copy(hingeSide = "RIGHT"))))
        assertNotNull(catalog.copy(materials = emptyList()).validate(item))
    }

    @Test fun coordinatesRespectReferenceAndHeight() {
        val holes = listOf(DoorHole(100,"TOP"),DoorHole(200,"TOP"),DoorHole(300,"TOP"),DoorHole(200,"BOTTOM"))
        val custom = manufacturing.copy(drillingMode = "CUSTOM",holes = holes)
        assertNull(catalog.validate(item.copy(manufacturing = custom)))
        assertNotNull(catalog.validate(item.copy(manufacturing = custom.copy(holes = holes.take(3)))))
        assertNotNull(catalog.validate(item.copy(manufacturing = custom.copy(holes = holes.take(3) + DoorHole(1900,"BOTTOM")))))
        assertNotNull(catalog.validate(item.copy(manufacturing = custom.copy(holes = holes.take(3) + DoorHole(2001,"BOTTOM")))))
    }

    @Test fun quoteMustMatchExactlyAndUnpricedNeedsManualReview() {
        val input = DoorInput(listOf(item))
        assertTrue(quote.matches(input))
        assertTrue(quote.copy(total = null,reasons = listOf("نیازمند بررسی")).matches(input))
        assertFalse(quote.copy(currency = "USD").matches(input))
        assertFalse(quote.matches(DoorInput(listOf(item.copy(widthMm = 100)))))
        assertFalse(quote.matches(DoorInput(listOf(item.copy(modelId = "other")))))
        assertFalse(quote.matches(DoorInput(listOf(item.copy(selections = emptyList())))))
    }

    @Test fun serverColorPriceBreakdownIsAdditiveAndCannotOverrideSelectedColor() {
        val raw = NetworkModule.json.encodeToString(DoorSnapshot.serializer(),quote.copy(total = "5000", lines = listOf(line.copy(total = "5000"))))
        val withColorPrice = raw.replace("\"item\":0", "\"item\":0,\"profileColorPrice\":{\"color\":\"BLACK\",\"basis\":\"PER_DOOR\",\"rate\":\"500\",\"amount\":\"500\"}")
        assertTrue(withColorPrice.contains("\"profileColorPrice\""))
        val decoded = NetworkModule.json.decodeFromString(DoorSnapshot.serializer(), withColorPrice)
        assertEquals("5000",decoded.total)
        assertTrue(decoded.matches(DoorInput(listOf(item))))
        assertFalse(decoded.matches(DoorInput(listOf(item.copy(manufacturing = manufacturing.copy(profileColor = "GOLD"))))))
    }

    @Test fun paymentNeedsExactAcceptedServerVersionBalanceAndNoPendingPayment() {
        val order = DoorRecord("o","N","buyer","AWAITING_DEPOSIT",5,2,listOf(item),
            DoorQuote("q",2,true,quote),"1000","3500",emptyList(),"date")
        assertEquals(3500L,order.verifiedOutstanding())
        assertNull(order.copy(remaining = "4500").verifiedOutstanding())
        assertNull(order.copy(customerAcceptedQuoteVersion = 1).verifiedOutstanding())
        assertNull(order.copy(status = "CANCELLED").verifiedOutstanding())
        assertNull(order.copy(payments = listOf(DoorPaymentStatus("PENDING"))).verifiedOutstanding())
        val pending = DoorPaymentStatus("PENDING", id = "verified-payment-1", amount = "3500", quoteId = order.quote.id)
        val existing = order.copy(payments = listOf(pending))
        assertNull(existing.verifiedOutstanding()) // a fresh payment is not available
        assertEquals(3500L, existing.verifiedOutstanding(resumeExisting = true))
        assertNull(existing.copy(payments = listOf(pending.copy(amount = "3499"))).verifiedOutstanding(resumeExisting = true))
        assertNull(existing.copy(payments = listOf(pending.copy(quoteId = "different"))).verifiedOutstanding(resumeExisting = true))
        assertNull(existing.copy(payments = listOf(pending.copy(id = null))).verifiedOutstanding(resumeExisting = true))
        assertNull(existing.copy(payments = listOf(pending, pending)).verifiedOutstanding(resumeExisting = true))
        assertNull(existing.copy(status = "CANCELLED").verifiedOutstanding(resumeExisting = true))
        assertNull(order.copy(quote = order.quote.copy(approved = false)).verifiedOutstanding())
    }
}
