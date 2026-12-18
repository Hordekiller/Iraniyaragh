package com.agon.app.data.remote

import org.junit.Assert.*
import org.junit.Test

class PlanningContractTest {
    @Test fun listSnapshotsOnlyCarryServerAcceptedFieldsAndExactVariant() {
        val dto = EditProject("پروژه",listOf(CartLineInput("black-variant",2)),null)
        val wire=NetworkModule.json.encodeToString(EditProject.serializer(),dto)
        assertTrue(wire.contains("\"variantId\":\"black-variant\""))
        assertFalse(wire.contains("expectedVersion"))
        assertFalse(wire.contains("price"))
        assertFalse(wire.contains("customerId"))
        assertTrue(NetworkModule.json.encodeToString(EditProject.serializer(),dto.copy(expectedVersion=4))
            .contains("\"expectedVersion\":4"))
        assertTrue(runCatching { dto.copy(items=dto.items+dto.items) }.isFailure)
        assertTrue(runCatching { dto.copy(items=(1..101).map { CartLineInput("v$it",1) }) }.isFailure)
        assertTrue(runCatching { dto.copy(expectedVersion=0) }.isFailure)
        assertTrue(runCatching { SaveProject(" ",10) }.isFailure)
    }

    @Test fun tradeParserPreservesSkuAndHandlesPersianNumberCanonicalDuplicatesAndBounds() {
        val input = parseQuickLines("Alfa-25  ۲\nمهره ۱ ، ٣\n")!!
        assertEquals(listOf(QuickLine("Alfa-25",2),QuickLine("مهره ۱",3)),input.lines)
        assertEquals("ALFA-25","Alfa-25".canonicalSku())
        assertNull(parseQuickLines("case 1\nCASE 2"))
        assertNull(parseQuickLines("dupe  A 1\nDUPE A 2"))
        assertNull(parseQuickLines("a ١٠٠٠٠٠٠"))
        assertNull(parseQuickLines("a 0"))
        assertNull(parseQuickLines("a 2\nb -1"))
        assertNull(parseQuickLines((1..101).joinToString("\n") { "sku-$it 1" }))
    }

    @Test fun tradeMayCommitOnlyAuthoritativeCompleteSnapshotMatchingAllRequestedQuantities() {
        val normal = MoneyDto("100","IRR")
        val selected = QuickLines(listOf(QuickLine("Alfa-25",2)))
        val line = QuickResult("ALFA-25",2,"READY",4,normal,normal)
        val reply = QuickPreview(listOf(line),"provider-preview",normal,normal)
        assertTrue(reply.matching(selected))
        assertTrue(reply.canCommit(selected))
        assertFalse(reply.copy(lines=listOf(line.copy(quantity=1))).canCommit(selected))
        assertFalse(reply.copy(lines=listOf(line.copy(available=1))).canCommit(selected))
        assertFalse(reply.copy(lines=listOf(line.copy(status="SKU_UNAVAILABLE"))).canCommit(selected))
        assertFalse(reply.copy(lines=listOf(line.copy(sku="another-sku"))).canCommit(selected))
        assertFalse(reply.copy(previewKey=null).canCommit(selected))
        assertFalse(reply.copy(cartPayable=null).canCommit(selected))
    }

    @Test fun creditRejectsWrongCustomerWrongPageAndForgedOrderPath() {
        val money=MoneyDto("10","IRR")
        val owner=CreditAccountSummary("own","ACTIVE",money,10,money,money,money,false)
        val doc=CreditDoc("d","SALE","first",money,money,money,"PAID","2026-01-01","2026-02-01")
        val page=CreditPage(owner,listOf(doc),1,0,25)
        assertTrue(page.matches("own",0,25))
        assertFalse(page.matches("other",0,25))
        assertFalse(page.matches("own",25,25))
        assertFalse(page.copy(documents=listOf(doc.copy(orderId="../d"))).matches("own",0,25))
        assertFalse(page.copy(account=null).matches("own",0,25))
        assertTrue(page.copy(account=null,documents=emptyList(),total=0).matches("own",0,25))
    }

    @Test fun compareUsesFourVerifiedSlugsAndDoesNotCompareUnknownValuesOrUnrelatedAttributes() {
        assertNull(compareToggle(listOf("a","b","c","d"),"e"))
        assertEquals(listOf("a","c"),compareToggle(listOf("a","b","c"),"b"))
        assertNull(compareToggle(emptyList(),"../product"))
        assertTrue(validCompareSlug("پایه-کابینت"))
        fun product(id:String, cat:String, option:String) = ProductDetailDto(id=id,slug="sample-$id",
            categoryId=cat, startingPrice=MoneyDto("105","IRR"),
            variants=listOf(VariantDto(id="v$id",attributeValues=listOf(
                AttributeValueDto(attributeNameFa="مدل",optionLabelFa=option,isVariantAxis=true)))))
        val p=product("a","same","الف")
        val q=product("b","different","ب")
        fun snap(dto: ProductDetailDto) = ProductDetailSnapshot(dto.toProduct(null,null,emptyMap()),emptyList(),dto.startingPrice)
        val cross = compareRows(listOf(snap(p),snap(q))).filter { it.technical }
        assertEquals(2,cross.size)
        assertTrue(cross.all { !it.different })
        val within=compareRows(listOf(snap(p),snap(q.copy(categoryId="same")))).filter { it.technical }.single()
        assertTrue(within.different)
        assertFalse(CompareRow("موجودی",listOf(null,"موجود")).different)
    }
}
