import { androidPaymentStart } from '../../../server/android-payment-start'

export const dynamic = 'force-dynamic'
export function GET(request: Request) { return androidPaymentStart(request) }
