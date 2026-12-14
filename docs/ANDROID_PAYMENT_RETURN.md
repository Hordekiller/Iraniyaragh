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

The association file publishes exactly the release certificate verified for
`com.agon.app`. Do not add a debug signing certificate. A different storefront
distribution signer requires a separately verified certificate before rollout.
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
3. On Android 12+, use `adb shell pm verify-app-links --re-verify com.agon.app`
   and check `adb shell pm get-app-links com.agon.app` for the verified apex.
   Open the link by tapping it from the result page (an explicit launch is more
   reliable than a redirect from the browser). Chrome may keep navigating in
   the current tab; system defaults can change behavior.
4. Trigger the verified App Link via a synthetic test intent without creating
   an order. The app must not mark anything paid, expose order details, or
   launch a second payment. When testing an existing order, only the owner can
   re-read the server status and no new gateway transaction is needed.
