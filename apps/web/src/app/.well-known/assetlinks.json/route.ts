import { appLinksAssociation } from '../../../server/android-payment-return'

export const dynamic = 'force-dynamic'
export function GET() { return appLinksAssociation() }
