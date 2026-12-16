import test from 'node:test'
import assert from 'node:assert/strict'
import { createBaleDeliveryWorker, createBaleReplyHandler } from './support-chat-bale.mjs'

const operator = { senderId: '44', chatId: '55' }
const update = { senderId: '44', chatId: '55', chatType: 'private', eventId: '100', replyToProviderMessageId: '200', text: 'جواب' }

test('disabled by default; ignores other operators, groups and unmapped replies', async () => {
  assert.equal(await createBaleReplyHandler({})(update), 'disabled')
  const accept = createBaleReplyHandler({ enabled: true, operator, repository: { recordMappedReplyOnce: async () => 'unmapped' } })
  for (const change of [{ senderId: '11' }, { chatId: '11' }, { chatType: 'group' }, { replyToProviderMessageId: '' }]) {
    assert.equal(await accept({ ...update, ...change }), 'ignored')
  }
  assert.equal(await accept(update), 'unmapped')
})

test('routes reverse-order replies exactly once to two independent site threads', async () => {
  const routes = new Map([['55:200', 'thread-A'], ['55:201', 'thread-B']])
  const seen = new Set()
  const posted = []
  const repository = { async recordMappedReplyOnce(row) {
    if (seen.has(row.eventId)) return 'duplicate'
    const thread = routes.get(row.chatId + ':' + row.replyToProviderMessageId)
    if (!thread) return 'unmapped'
    seen.add(row.eventId)
    posted.push([thread, row.text])
    return 'posted'
  } }
  const accept = createBaleReplyHandler({ enabled: true, operator, repository })
  const second = { ...update, eventId: '101', replyToProviderMessageId: '201', text: 'دوم' }
  assert.deepEqual(await Promise.all([accept(second), accept(update), accept(second)]), ['posted', 'posted', 'duplicate'])
  assert.deepEqual(posted, [['thread-B', 'دوم'], ['thread-A', 'جواب']])
})

test('only sends fixed notice and quarantines unknown delivery', async () => {
  let claimed = false
  let uncertain = false
  const repository = {
    async claimOneNotification() { if (claimed) return null; claimed = true; return { id: 'notice-1', chatId: '55', privateText: 'never-forward' } },
    async markDeliveryUncertain(id) { assert.equal(id, 'notice-1'); uncertain = true },
  }
  const worker = createBaleDeliveryWorker({ enabled: true, operator, repository, transport: { async sendNotification(notice) {
    assert.deepEqual(Object.keys(notice).sort(), ['chatId', 'text'])
    assert.ok(!notice.text.includes('never-forward'))
    throw new Error('test transport outcome unknown')
  } } })
  assert.equal(await worker(), 'uncertain')
  assert.equal(uncertain, true)
  assert.equal(await worker(), 'empty')
})

test('outbox must never send to another chat; successful delivery maps the exact returned ID', async () => {
  const rows = [{ id: 'foreign', chatId: '12' }, { id: 'valid', chatId: '55' }]
  const events = []
  const repository = {
    async claimOneNotification() { return rows.shift() },
    async markDeliveryUncertain(id) { events.push(['uncertain', id]) },
    async markDeliveredAndMap(id, mapping) { events.push(['mapped', id, mapping]) },
  }
  const worker = createBaleDeliveryWorker({ enabled: true, operator, repository, transport: { async sendNotification({ chatId }) {
    assert.equal(chatId, '55')
    return '265'
  } } })
  assert.equal(await worker(), 'uncertain')
  assert.equal(await worker(), 'delivered')
  assert.deepEqual(events, [['uncertain', 'foreign'], ['mapped', 'valid', { chatId: '55', providerMessageId: '265' }]])
})
