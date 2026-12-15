/**
 * Isolated text-only support chat delivery policy. No real transport is provided.
 * The site remains authoritative; the repository must implement the atomic
 * operations below with unique event keys and operator-bound delivery mappings.
 */
export function createBaleReplyHandler({ enabled = false, operator, repository }) {
  const validId = value => typeof value === 'string' && /^[1-9][0-9]{0,19}$/.test(value)
  if (enabled && (!validId(operator?.senderId) || !validId(operator?.chatId))) {
    throw new Error('Exactly one private operator must be configured')
  }
  return async function acceptAuthenticatedUpdate(update) {
    if (!enabled) return 'disabled'
    const { eventId, senderId, chatId, chatType, replyToProviderMessageId, text } = update ?? {}
    if (chatType !== 'private' || senderId !== operator.senderId || chatId !== operator.chatId) return 'ignored'
    if (!validId(eventId) || !validId(replyToProviderMessageId) || typeof text !== 'string') return 'ignored'
    const message = text.trim()
    if (!message || message.length > 2000) return 'ignored'
    // One transaction: check/insert event key, resolve exact mapped outbound
    // message for this operator, and append to the owner's website thread.
    return repository.recordMappedReplyOnce({ eventId, senderId, chatId, replyToProviderMessageId, text: message })
  }
}

export function createBaleDeliveryWorker({ enabled = false, operator, repository, transport }) {
  if (enabled && !/^[1-9][0-9]{0,19}$/.test(operator?.chatId ?? '')) {
    throw new Error('Exactly one private operator must be configured')
  }
  return async function deliverNotification() {
    if (!enabled) return 'disabled'
    const row = await repository.claimOneNotification()
    if (!row) return 'empty'
    if (row.chatId !== operator.chatId) {
      await repository.markDeliveryUncertain(row.id)
      return 'uncertain'
    }
    // Only the site-generated fixed notification is allowed while forwarding
    // customer-submitted body/identity is not separately approved.
    let providerMessageId
    try {
      providerMessageId = await transport.sendNotification({ chatId: row.chatId, text: 'پیام جدید پشتیبانی در وب‌سایت ایرانی یراق.' })
    } catch {
      await repository.markDeliveryUncertain(row.id)
      return 'uncertain'
    }
    if (typeof providerMessageId !== 'string' || !/^[1-9][0-9]{0,19}$/.test(providerMessageId)) {
      await repository.markDeliveryUncertain(row.id)
      return 'uncertain'
    }
    // A DB error here leaves the row claimed. Recovery must quarantine expired
    // claims as uncertain rather than re-send. No auto retry is permitted.
    await repository.markDeliveredAndMap(row.id, { chatId: row.chatId, providerMessageId })
    return 'delivered'
  }
}
