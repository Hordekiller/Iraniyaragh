import { newsletterUnsubscribeDocument } from '../../../server/newsletter-unsubscribe'

export const dynamic = 'force-dynamic'
export function GET() { return newsletterUnsubscribeDocument() }
