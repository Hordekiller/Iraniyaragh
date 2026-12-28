export type Slot = 1 | 2
export type Session = { token: string; slot: Slot; expiresAt: string }
export type Summary = {
  id: string; orderNumber: string; paidAt: string; status: 'PAID'; grandTotalIrr: string;
  shippingMethod: string | null; itemCount: number;
  fulfillmentStatus: 'PENDING' | 'PROCESSING' | 'READY_TO_SHIP' | 'SHIPPED' | 'DELIVERED' | null;
}
export type Orders = { items: Summary[]; page: number; hasMore: boolean }
export type Order = Summary & {
  customer: { name: string | null; phone: string | null }
  recipient: { name: string | null; phone: string | null; address: string | null; postalCode: string | null } | null
  shippingMethodCode: string | null; trackingCode: string | null; invoiceNumber: string | null;
  carrier: string | null; dispatchedAt: string | null; invoicePublished: boolean | null; refundStatus: null;
  subtotalIrr: string; shippingIrr: string; discountIrr: string;
  items: Array<{ name: string; variant: string | null; sku: string | null; quantity: number; unitPriceIrr: string; lineTotalIrr: string }>
}
export type Conversation = {
  id: string; name: string | null; latestAt: string; lastSender: 'CUSTOMER' | 'OPERATOR'; operatorSlot: Slot | null;
}
export type Inbox = { threads: Conversation[]; nextCursor: string | null }
export type Message = {
  id: string; createdAt: string; sender: 'CUSTOMER' | 'OPERATOR'; operatorSlot: Slot | null; text: string; hasImage?: boolean;
}
export type Thread = {
  id: string; name: string | null; mobile: string | null; revision: string; generation: string;
  peerTyping: boolean; messages: Message[]; nextBefore: string | null; imagesAvailable?: true
}
export type FetchPanel = <T>(path: string, method?: 'GET' | 'POST' | 'DELETE', body?: object) => Promise<T>
