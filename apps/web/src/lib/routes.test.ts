import { expect, it } from 'vitest'
import { isPrivateJourneyPath } from './private-journey-path'
import { ROUTES } from './routes'

it('keeps owned orders, result links and invoice lookups inside the private journey', () => {
  const order = 'order_431'
  const paths = [ROUTES.order(order), ROUTES.payment(order), ROUTES.paymentResult(order), ROUTES.invoice(order)]
  expect(paths).toEqual(['/orders/order_431', '/payment/order_431', '/payment/order_431/result', '/account/invoices/order_431'])
  for (const path of paths) expect(isPrivateJourneyPath(path.slice(1).split('/'))).toBe(true)
  expect(ROUTES.invoice('a/b?x#y')).toBe('/account/invoices/a%2Fb%3Fx%23y')
})

it('keeps discovery and help destinations public and encodes support topics as one segment', () => {
  const topic = 'پرداخت/لغو?'
  const paths = [ROUTES.helpTopic(topic), ROUTES.blogPost(topic), ROUTES.category('hinges'), ROUTES.product('handle')]
  expect(paths).toEqual(['/help/' + encodeURIComponent(topic), '/blog/' + encodeURIComponent(topic), '/categories/hinges', '/products/handle'])
  for (const path of paths) expect(isPrivateJourneyPath(path.slice(1).split('/'))).toBe(false)
})
