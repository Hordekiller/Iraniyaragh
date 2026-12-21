# iraniyaragh.com

Native Android customer app imported from the integrated Android tree at
`431d3ea`. The project is named `iraniyaragh.com` and the launcher shows `ایرانی یراق`. The Myket release uses the owner-reserved application ID `com.iraniyaragh.app` and the approved Myket release signer. The old `com.agon.app` was not accepted by Myket; Android treats the new package as a separate installation. The Kotlin namespace stays unchanged.

Use JDK 17, Android platform 36 and Build Tools 36.0.0. From here run
`./gradlew test lint assembleDebug assembleRelease bundleRelease`.
Debug signing uses the developer's local Android SDK keystore. Release
outputs are unsigned. No distribution keys are stored here.

See [release checks](../../docs/mobile/AGON_ANDROID_RELEASE_CHECKLIST.md).

## Merchant payment handoff

Release only after the merchant page and continuation API in #658 are live on
`iraniyaragh.com`. Ordinary and custom-door payments open the same HTTPS page
at `/app/payment-start`. Its fragment holds the order ID and provider authority.
Never log or share this URL. Only the merchant page may link to StartPay.
The browser action uses `/app/payment-return?order=…` without the authority.
On return, read the signed-in customer's order again. Closing the browser or
receiving a link is never proof of payment. Test cancellation, repeated return
and provider verification for both order types before distribution.

The launcher and splash use the original `assets/brand/source/mark.png`.
The account and about screens use the store's `apps/web/public/brand/wordmark-864.webp`.
Both files are copied unchanged and checked by the identity test.

## Validation

The CI job runs the project Detekt rules against Kotlin sources, Android lint,
JVM tests for both variants, API method/path checks, package integrity and
16 KiB ZIP alignment. The debug APK installs as `com.iraniyaragh.app.debug` so it
can coexist with the customer app. Release APK and bundle stay unsigned.

For the Compose smoke check, install the debug APK on an authorized test
emulator and run `ANDROID_SERIAL=<serial> python3 .github/scripts/android-smoke.py`
from the repository root. The check starts the debug app, waits for the Persian
home screen, opens the shop and verifies its title. It also sends synthetic warm and cold
return intents to the debug activity and checks the sign-in prompt. No credentials
or real orders are involved. It exercises the public catalog and requires network access. Test
payment return and signing separately under the release checklist.
