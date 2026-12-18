# iraniyaragh.com

Native Android customer app imported from the integrated Android tree at
`431d3ea`. The launcher name is the domain. Keep the existing application ID
`com.agon.app` and use the original release signer for updates.

Use JDK 17, Android platform 36 and Build Tools 36.0.0. From here run
`./gradlew test lint assembleDebug assembleRelease bundleRelease`.
Debug signing uses the developer's local Android SDK keystore. Release
outputs are unsigned. No distribution keys are stored here.

See [release checks](../../docs/mobile/AGON_ANDROID_RELEASE_CHECKLIST.md).

## Validation

The CI job runs the project Detekt rules against Kotlin sources, Android lint,
JVM tests for both variants, API method/path checks, package integrity and
16 KiB ZIP alignment. The debug APK installs as `com.agon.app.debug` so it
can coexist with the customer app. Release APK and bundle stay unsigned.

For the Compose smoke check, install the debug APK on an authorized test
emulator and run `ANDROID_SERIAL=<serial> python3 .github/scripts/android-smoke.py`
from the repository root. The check starts the debug app, waits for the Persian
home screen, opens the shop and verifies its title. It uses no credentials or
orders. It exercises the public catalog and requires network access. Test
payment return and signing separately under the release checklist.
