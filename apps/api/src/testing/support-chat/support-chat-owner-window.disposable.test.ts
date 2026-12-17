import { expect, it, vi } from 'vitest';
import type { Prisma } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service';
import type { AuthPrincipalContext } from '../../modules/auth/auth-principal.service';
import { SupportChatController } from '../../modules/support-chat/support-chat.controller';
import { expandOneBaleNotice, SupportChatBaleAdapter } from '../../modules/support-chat/support-chat-bale.adapter';
import { baleOwnerOrder, baleOwnerWindow, ownerContactRoutingVersion } from '../../modules/support-chat/support-chat-bale-owner-test';
import { processOnePaidOrderBale } from '../../modules/support-chat/support-chat-bale-paid-order';

it('scopes owner text and one explicit paid order through PostgreSQL under a non-UTC timezone', async () => {
  const socket = process.env.SUPPORT_CHAT_DISPOSABLE_SOCKET ?? '';
  expect(socket).toMatch(/^\/tmp\/iy-support-chat-test\.[A-Za-z0-9]+$/u);
  const datasourceUrl = 'postgresql://postgres@localhost:5432/iy_support_disposable?host=' + encodeURIComponent(socket);
  expect(process.env.DATABASE_URL).toBe(datasourceUrl);
  const prisma = new PrismaService({ datasourceUrl });
  const deniedNetwork = vi.spyOn(globalThis,'fetch').mockRejectedValue(new Error('No external network allowed'));
  const op = [{ senderId: '51', chatId: '52' }, { senderId: '61', chatId: '62' }] as const;
  const notices: { chatId:string; text:string }[] = [];
  const send = async (input: { chatId:string; text:string }) => {
    expect(op.map(account => account.chatId)).toContain(input.chatId);
    notices.push(input);
    return String(notices.length);
  };
  const ownerId = 'synthetic-owner-commission';
  const otherId = 'synthetic-nonowner-commission';
  const owner = { userId: ownerId } as AuthPrincipalContext;
  const other = { userId: otherId } as AuthPrincipalContext;
  const phone = '+989000000011';
  const otherPhone = '+989000000012';
  const contact = { name: 'مشتری آزمایشی', mobile: phone };
  const begin = new Date(Date.now() - 3_000);
  const expiry = new Date(begin.getTime() + 120_000);
  const signal = new AbortController().signal;
  try {
    expect(await prisma.$queryRaw`SELECT current_setting('TimeZone') as z`).toEqual([{ z: 'Asia/Tehran' }]);
    for (const [k,v] of Object.entries({
      NODE_ENV: 'production', SUPPORT_CHAT_ENABLED: 'true', SUPPORT_CHAT_BALE_OUTBOX_ENABLED: 'true',
      SUPPORT_CHAT_BALE_POLLING_ENABLED: 'true',
    })) vi.stubEnv(k,v);
    await prisma.user.createMany({ data: [
      { id: ownerId, mobile: phone, isMobileVerified: true, createdAt: new Date(+begin-1000), mobileVerifiedAt: begin, status:'ACTIVE' },
      { id: otherId, mobile: otherPhone, isMobileVerified: true, createdAt: new Date(+begin-1000), mobileVerifiedAt: begin, status:'ACTIVE' },
    ] });
    const ctrl = new SupportChatController(prisma);
    const old = await ctrl.append(owner, { clientKey:'owner-before-toggle-01', content:'پیام پیش از فعال شدن' });
    vi.stubEnv('SUPPORT_CHAT_BALE_OWNER_TEST_ENABLED','true');
    vi.stubEnv('SUPPORT_CHAT_BALE_OWNER_TEST_DISCLOSURE_APPROVED','true');
    vi.stubEnv('SUPPORT_CHAT_BALE_OWNER_TEST_USER_ID',ownerId);
    vi.stubEnv('SUPPORT_CHAT_BALE_OWNER_TEST_STARTS_AT',begin.toISOString());
    vi.stubEnv('SUPPORT_CHAT_BALE_OWNER_TEST_EXPIRES_AT',expiry.toISOString());
    // Simulated operator config contains stale broad flags. Owner mode still suppresses them.
    vi.stubEnv('SUPPORT_CHAT_CONTACT_REQUIRED','true');
    vi.stubEnv('SUPPORT_CHAT_BALE_TEXT_FORWARDING','true');
    vi.stubEnv('SUPPORT_CHAT_BALE_TEXT_DISCLOSURE_APPROVED','true');
    vi.stubEnv('SUPPORT_CHAT_BALE_TEXT_NOT_BEFORE',begin.toISOString());
    expect((await ctrl.messages(owner)).data.contact).toEqual({ required:true, verifiedMobile:phone });
    expect((await ctrl.messages(other)).data.contact).toBeUndefined();
    await expect(ctrl.append(owner,{ clientKey:'owner-bad-contact-key',content:'مطابقت شماره بررسی شود',contact:{...contact,mobile:otherPhone} })).rejects.toThrow('Confirm');
    await expect(ctrl.append(other,{ clientKey:'unscoped-contact-key',content:'خارج از حساب مجاز',contact })).rejects.toThrow('disabled');
    const body = 'پیام آزمایشی درباره انتخاب پایه';
    const privateOtherBody = 'پیام غیرمجاز برای ارسال متن';
    await ctrl.append(owner,{ clientKey:'owner-commission-good',content:body,contact });
    const foreign = await ctrl.append(other,{ clientKey:'other-commission-message',content:privateOtherBody });
    const sensitive = await ctrl.append(owner,{ clientKey:'owner-commission-otp',content:'رمز آزمایشی ۱۲۳۴۵' });
    const window = baleOwnerWindow()!;
    const recorded = await prisma.$queryRaw<{ version:string|null }[]>`
      SELECT "baleTextRoutingVersion" AS version FROM "SupportChatMessage"
      WHERE "id" IN (${old.data.message.id}, ${foreign.data.message.id}, ${sensitive.data.message.id})
    `;
    expect(recorded).toHaveLength(3);
    expect(recorded.every(x=>x.version===null)).toBe(true);
    // Deliberately adversarial fixture in this disposable database: even a
    // stored matching marker is not a substitute for the current thread owner.
    const tag = ownerContactRoutingVersion(window,{ mobile:phone,verifiedAt:begin });
    await prisma.$executeRaw`UPDATE "SupportConversation" SET "contactName" = 'Synthetic other', "contactMobile" = ${otherPhone}
      WHERE "ownerId" = ${otherId}`;
    await prisma.$executeRaw`UPDATE "SupportChatMessage" SET "baleTextRoutingVersion" = ${tag}
      WHERE "id" = ${foreign.data.message.id}`;
    const adapters = op.map(operator => new SupportChatBaleAdapter(prisma,operator,{sendNotification:send},null,op,window));
    for (let i=0;i<4;i++) {
      expect(await expandOneBaleNotice(prisma,op)).toBe('expanded');
      for(const adapter of adapters) expect(await adapter.deliverOne()).toBe('delivered');
    }
    expect(notices).toHaveLength(8);
    const full = notices.filter(input=>input.text.includes(body));
    expect(full.map(input=>input.chatId).sort()).toEqual(['52','62']);
    expect(full.every(x=>x.text.includes(phone) && x.text.includes(contact.name))).toBe(true);
    expect(notices.some(x=>x.text.includes(privateOtherBody) || x.text.includes('۱۲۳۴۵') ||
      x.text.includes('پیام پیش از فعال شدن') || x.text.includes(otherPhone))).toBe(false);

    const waitingBody='پیام منتظر انقضای آزمایش';
    await ctrl.append(owner,{ clientKey:'owner-commission-expires',content:waitingBody });
    expect(await expandOneBaleNotice(prisma,op)).toBe('expanded');
    const clock=vi.spyOn(Date,'now').mockReturnValue(+expiry);
    for(const adapter of adapters) expect(await adapter.deliverOne()).toBe('delivered');
    expect(notices.some(x=>x.text.includes(waitingBody))).toBe(false);
    expect((await ctrl.messages(owner)).data.contact).toBeUndefined();
    clock.mockRestore();

    const changedMobile = '+989000000013';
    const beforeChange = 'پیام قدیمی پیش از تغییر شماره';
    const afterChange = 'پیام تازه پس از ثبت دوباره شماره';
    await ctrl.append(owner,{ clientKey:'owner-before-phone-recheck',content:beforeChange });
    await prisma.user.update({where:{id:ownerId},data:{mobile:changedMobile,mobileVerifiedAt:new Date()}});
    expect((await ctrl.messages(owner)).data.contact).toEqual({required:true,verifiedMobile:changedMobile});
    await expect(ctrl.append(owner,{ clientKey:'owner-confirm-number-missing',content:afterChange })).rejects.toThrow('Confirm');
    await ctrl.append(owner,{ clientKey:'owner-reconfirmed-phone-001',content:afterChange,
      contact:{name:contact.name,mobile:changedMobile} });
    expect((await ctrl.messages(owner)).data.contact).toEqual({required:false,verifiedMobile:changedMobile});
    for(let i=0;i<2;i++) {
      expect(await expandOneBaleNotice(prisma,op)).toBe('expanded');
      for(const adapter of adapters) expect(await adapter.deliverOne()).toBe('delivered');
    }
    const lastFour = notices.slice(-4);
    expect(lastFour.every(x=>!x.text.includes(beforeChange) && !x.text.includes(phone))).toBe(true);
    expect(lastFour.filter(x=>x.text.includes(afterChange) && x.text.includes(changedMobile)).map(x=>x.chatId).sort()).toEqual(['52','62']);

    const shoppers = await Promise.all([[ownerId,changedMobile],[otherId,otherPhone]].map(([userId,mobile]) =>
      prisma.customer.create({ data:{ userId,mobile } })));
    const product=await prisma.product.create({ data:{ name:'کالای آزمون',slug:'local-owner-order-fixture' } });
    const variant=await prisma.productVariant.create({ data:{
      productId:product.id,sku:'TEST-OWNER-001',skuKey:'TEST-OWNER-001',combinationSignature:'fixture-owner',salePrice:1000n
    }});
    async function add(id:string, customerId:string, environment='live', refundedAmount=0n, createdAt = new Date(),
      pickup = true, recipientMobile=changedMobile) {
      const row = await prisma.order.create({ data:{
        id,number:id,createdAt,customerId,status:'PAID',subtotal:2000n,grandTotal:2000n,shippingMethod:pickup?'pickup':'courier',
        shippingMethodTitle:pickup?'تحویل حضوری':'ارسال',shippingPolicyRevision:'fixture',pricePolicyRevision:'fixture',
        reservationExpiresAt:new Date(),addressSnapshot:{recipient:contact.name,mobile:recipientMobile,postalCode:'0000000000'},
        items:{ create:{ variantId:variant.id,sku:variant.sku,title:product.name,productTitle:product.name,
          variantTitle:'رنگ آزمایشی',ordinal:1,quantity:2,unitPrice:1000n,total:2000n } },
      }});
      const p=await prisma.payment.create({ data:{ orderId:row.id,status:'PAID',refundedAmount,provider:'fixture-only',
        gatewayEnvironment:environment,amount:2000n,authority:'NOT-REAL',referenceId:'NOT-REAL',idempotencyKey:'qa-'+id,
        idempotencyFingerprint:'a'.repeat(64) } });
      await prisma.outboxEvent.create({ data:{ topic:'PAYMENT_VERIFIED',aggregateType:'payment',aggregateId:p.id,payload:{},
        createdAt:new Date(),deduplicationKey:'test-'+id,effect:{create:{kind:'CUSTOMER_ORDER_PAID',subjectId:row.id,createdAt:new Date()}} } });
      return row;
    }
    // A real-looking effect for each ineligible case ensures the selector enforces the boundary.
    const rejections = [
      await add('fixture-other-commission', shoppers[1].id),
      await add('fixture-sandbox-commission',shoppers[0].id,'sandbox'),
      await add('fixture-refunded-commission',shoppers[0].id,'live',500n),
      await add('fixture-prewindow-commission',shoppers[0].id,'live',0n,new Date(+begin-3000)),
      await add('fixture-recipient-commission',shoppers[0].id,'live',0n,new Date(),true,otherPhone),
      await add('fixture-shipping-commission',shoppers[0].id,'live',0n,new Date(),false,changedMobile),
    ];
    const unmarked = await add('fixture-unmarked-commission',shoppers[0].id);
    const expected = await add('fixture-expected-commission',shoppers[0].id);
    async function consume(id:string,amount:string) {
      vi.stubEnv('SUPPORT_CHAT_BALE_OWNER_TEST_ORDER_ID',id);
      vi.stubEnv('SUPPORT_CHAT_BALE_OWNER_TEST_AMOUNT_IRR',amount);
      return processOnePaidOrderBale({ prisma,operators:op,cutover:begin,send,signal,ownerOrder:baleOwnerOrder() });
    }
    for (const row of rejections) expect(await consume(row.id,'2000')).toBe('idle');
    expect(await consume(expected.id,'2100')).toBe('idle');
    expect(notices.filter(x=>x.text.startsWith('#سفارش_پرداخت_شده'))).toHaveLength(0);
    expect(await consume(expected.id,'2000')).toBe('sent');
    // No second eligible checkout may claim the same window, and a different
    // window or broad worker cannot resume this half-delivered checkout.
    expect(await consume(unmarked.id,'2000')).toBe('idle');
    vi.stubEnv('SUPPORT_CHAT_BALE_OWNER_TEST_EXPIRES_AT',new Date(+expiry-1000).toISOString());
    expect(await consume(expected.id,'2000')).toBe('idle');
    vi.stubEnv('SUPPORT_CHAT_BALE_OWNER_TEST_EXPIRES_AT',expiry.toISOString());
    vi.stubEnv('SUPPORT_CHAT_BALE_OWNER_TEST_ENABLED','false');
    await prisma.payment.updateMany({where:{orderId:{not:expected.id}},data:{status:'CANCELLED'}});
    expect(await processOnePaidOrderBale({ prisma,operators:op,cutover:begin,send,signal })).toBe('idle');
    vi.stubEnv('SUPPORT_CHAT_BALE_OWNER_TEST_ENABLED','true');
    expect(await consume(expected.id,'2000')).toBe('sent');
    expect(await consume(expected.id,'2000')).toBe('idle');
    const paid = notices.filter(x=>x.text.startsWith('#سفارش_پرداخت_شده'));
    expect(paid.map(input=>input.chatId).sort()).toEqual(['52','62']);
    expect(paid.every(x=>x.text.includes(expected.number) && x.text.includes('رنگ آزمایشی') &&
      x.text.includes(changedMobile) && !x.text.includes('کدپستی:'))).toBe(true);

    const rebased = new Date(Date.now()-10);
    vi.stubEnv('SUPPORT_CHAT_BALE_OWNER_TEST_STARTS_AT',rebased.toISOString());
    vi.stubEnv('SUPPORT_CHAT_BALE_OWNER_TEST_EXPIRES_AT',new Date(+rebased+60_000).toISOString());
    const claimedThenRevoked = await add('fixture-postclaim-commission',shoppers[0].id);
    vi.stubEnv('SUPPORT_CHAT_BALE_OWNER_TEST_ORDER_ID',claimedThenRevoked.id);
    vi.stubEnv('SUPPORT_CHAT_BALE_OWNER_TEST_AMOUNT_IRR','2000');
    // Simulate the account changing after the committed paid claim but before
    // worker delivery; a real Postgres transaction and policy read are used.
    const transition = vi.fn(async (work: (tx: Prisma.TransactionClient) => Promise<unknown>) => {
      const result = await prisma.$transaction(work);
      if (result) await prisma.user.update({where:{id:ownerId},data:{mobile:'+989000000014',mobileVerifiedAt:new Date()}});
      return result;
    });
    const raced = new Proxy(prisma,{
      get(target,key,receiver) {
        if (key === '$transaction') return transition;
        const value:unknown = Reflect.get(target,key,receiver);
        return typeof value === 'function' ? value.bind(target) : value;
      },
    });
    const attempted = vi.fn(send);
    await expect(processOnePaidOrderBale({ prisma:raced,operators:op,cutover:rebased,send:attempted,signal,
      ownerOrder:baleOwnerOrder() })).resolves.toBe('uncertain');
    expect(transition).toHaveBeenCalledOnce();
    expect(attempted).not.toHaveBeenCalled();
    await expect(processOnePaidOrderBale({ prisma,operators:op,cutover:rebased,send:attempted,signal,
      ownerOrder:baleOwnerOrder() })).resolves.toBe('idle');
    expect(attempted).not.toHaveBeenCalled();
    expect(deniedNetwork).not.toHaveBeenCalled();
  } finally { vi.restoreAllMocks(); vi.unstubAllEnvs(); await prisma.$disconnect(); }
},45_000);
