import { browserPaymentFallback } from '../../../server/android-payment-return'

export const dynamic = 'force-dynamic'
export function GET(request: Request) { return browserPaymentFallback(request) }
