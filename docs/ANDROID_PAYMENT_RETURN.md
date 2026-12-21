# Android payment return, scoped rollout

The ZarinPal callback remains unchanged: normal orders still redirect to
`/payment/:id/result`, unknown verification to `/payment-return`, and custom
door orders to the existing custom-door detail. Neither redirection nor query
parameters are evidence of payment. Customer order status continues to require
the authenticated owner request and server verification.

Set `ANDROID_PAYMENT_RETURN_ENABLED=true` only after release approval and
verification of the intended release artifact. Default is off. Production gate
also requires `APP_ENVIRONMENT=production` and
`PUBLIC_WEB_ORIGIN=https://iraniyaragh.com`; fixtures must not be used in a
deployable image. Change only the storefront service flag to roll back. The
website result page remains usable normally.

The association file publishes distinct package/certificate pairs: the legacy `com.agon.app` with its original release certificate, and the owner-reserved `com.iraniyaragh.app` with the verified Myket release certificate. Never associate debug signing certificates or the conflicting package with the new signer. The new package constitutes a separate installation.
The app-side intent filter must stay limited to `/app/payment-return`.

## No-charge smoke after approved rollout
1. Fetch `https://iraniyaragh.com/.well-known/assetlinks.json` over HTTPS without
   redirects. Expect HTTP 200, JSON, the app package and the exact public
   SHA‑256 of the installed release. Disabled mode should respond 404.
2. Open `https://iraniyaragh.com/payment/fixture-not-an-order/result` while signed
   out. Expect return-to-app link, no order number or private payment state,
   and no initiation. Without the release app, selecting the link should show a
   static browser fallback with the original result link; this is not payment
   verification.
3. On Android 12+, use `adb shell pm verify-app-links --re-verify com.iraniyaragh.app`
   and check `adb shell pm get-app-links com.iraniyaragh.app` for the verified apex.
   Open the link by tapping it from the result page (an explicit launch is more
   reliable than a redirect from the browser). Chrome may keep navigating in
   the current tab; system defaults can change behavior. A user-initiated package-specific Android Intent link is available on the fallback page, targeting only the Myket package. If opening fails, it returns to the same static HTTPS browser fallback, without initiating payment.
4. Trigger the verified App Link via a synthetic test intent without creating
   an order. The app must not mark anything paid, expose order details, or
   launch a second payment. When testing an existing order, only the owner can
   re-read the server status and no new gateway transaction is needed.

## Android merchant entry

[Zarinpal's domain guidance](https://www.zarinpal.com/blog/الزام-تطابق-دامنه-در-فرآیند-پرداخت/)
requires the browser to depart from the registered website. A native StartPay
launch or a forged referrer is insufficient. Roll out the API and storefront
before distributing a compatible app. Verify the existing gate, HTTPS host,
registered terminal, live callback URL, and release signer separately.

1. Keep the existing authenticated order lookup, idempotent payment initiation,
   and amount, provider, environment and redirect checks. For both order kinds
   the app opens the merchant document at
   `https://iraniyaragh.com/app/payment-start#<orderId>.<authority>`.
   Never append a target URL, access token, amount or callback status. Never
   log the fragment. Never fall back to direct StartPay.
2. The standalone document clears the fragment before making a same-origin,
   credential-free JSON POST of that pair to
   `/api/v1/payments/zarinpal/android-continuation`. This is a read-only
   capability check. It returns no order data and cannot initiate or verify a
   payment. Only a 204 permits a user click to the fixed live StartPay address.
   A stale, missing, ambiguous or disabled response must leave the link absent.
   On failure, close the tab and read the authenticated order in the app.
3. The existing API verifies callbacks. Known order and custom-door pages
   offer a link to the exact order. An unknown callback cannot supply an
   order link. Do not assert success from any navigation or callback argument.
4. In isolated browser tests intercept **all** requests. Confirm the document
   URL has no fragment after load, no cookie reaches the pair check, no request
   reaches the gateway before a click, and only the merchant origin is passed
   as Referer. Exercise ordinary and door balances, cancellation, duplicate
   returns and expired attempts. This does not establish provider acceptance.

When the operating system keeps the return in the browser, the public page
offers both authenticated destinations for the exact order ID. The ordinary
order endpoint excludes custom doors. Do not use the query to claim a payment
result or to fetch order data on that page. Continuation also rejects a gateway
authority shared by multiple payment records and a door payment allocated to
a different quote, even if the amount is unchanged.
