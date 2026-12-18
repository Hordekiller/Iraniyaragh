# iraniyaragh.com

Native Android customer app imported from the integrated Android tree at
`431d3ea`. The launcher name is the domain. Keep the existing application ID
`com.agon.app` and use the original release signer for updates.

Use JDK 17, Android platform 36 and Build Tools 36.0.0. From here run
`./gradlew test lint assembleDebug assembleRelease bundleRelease`.
Debug signing uses the developer's local Android SDK keystore. Release
outputs are unsigned. No distribution keys are stored here.

See [release checks](../../docs/mobile/AGON_ANDROID_RELEASE_CHECKLIST.md).
