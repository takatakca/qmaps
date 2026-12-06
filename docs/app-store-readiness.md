# QMAPS — Native App Store Readiness

_Last reviewed: 2026-12-05_

The store candidates are the native Android and iOS applications. Android uses Kotlin, iOS uses SwiftUI, and both use the independent QMAPS API. The browser's Add to Home Screen flow is separate and does not count as a store build. The former Lovable/Bubblewrap instructions applied to the retired web-wrapper route.

## Native QA files

The [native CI run on `2788fb0`](https://github.com/takatakca/qmaps/actions/runs/46789083029) passed on Android and iOS. Its mobile source tree and native workflow are identical to those in `7f3bd61`. Use these artifacts for the current native sources. For a candidate that changes those inputs, use a passing run for that candidate instead.

PR [#281](https://github.com/takatakca/qmaps/pull/281) added certificate verification for Android bundles. PR [#285](https://github.com/takatakca/qmaps/pull/285) added a separate Amazon release APK and made owner signing mandatory; PR [#286](https://github.com/takatakca/qmaps/pull/286) stabilized the Android search instrumentation. On [native CI run #56](https://github.com/takatakca/qmaps/actions/runs/47592208170), Android and iOS checks passed on the PR candidate. On [main native run #57](https://github.com/takatakca/qmaps/actions/runs/47592818262), the Android emulator and certificate checks passed but the production signing step failed because the QMAPS owner upload key is not configured in GitHub Actions. The iOS simulator job passed. Consequently there is **no owner-signed Android AAB/APK from this run**, and no new app-store submission or approval is demonstrated. The failed Amazon submission of November 26 used a debug-signed APK.

| Artifact | What it is | What CI proved |
|---|---|---|
| [QMAPS-Android-test-APK](https://github.com/takatakca/qmaps/actions/runs/46789083029/artifacts/15561900468) | Debug-signed native APK | It installed, started and ran UI checks on an emulator |
| [QMAPS-Android-release-bundle-unsigned](https://github.com/takatakca/qmaps/actions/runs/46789083029/artifacts/15561685772) | Unsigned Android App Bundle | The release configuration compiled |
| [QMAPS-iOS-builds](https://github.com/takatakca/qmaps/actions/runs/46789083029/artifacts/15560631936) | Simulator app and unsigned iPhone app | Both built, and the app started on the simulator |

These GitHub Actions artifacts expire on 2027-03-02. None proves installation on a physical device, a signed store candidate or a submission. The older [RC3](https://github.com/takatakca/qmaps/releases/tag/mobile-1.0.0-rc.3) and [RC4](https://github.com/takatakca/qmaps/releases/tag/mobile-1.0.0-rc.4) files are historical. See the [native source and build guide](https://github.com/takatakca/qmaps/tree/main/mobile).

## Current blocking gate — Android distribution

The production workflow expects four GitHub Actions secrets: `QMAPS_UPLOAD_STORE_B64`, `QMAPS_UPLOAD_STORE_PASSWORD`, `QMAPS_UPLOAD_KEY_ALIAS`, and `QMAPS_UPLOAD_KEY_PASSWORD`. The signing material must come from the verified QMAPS owner signing service or its authorized vault, and must match the certificate pinned in `mobile/tools/VerifyStoreBundle.java` and `mobile/tools/verify-store-apk.sh`. Do not generate a replacement upload identity or commit credentials merely to make CI green. The signed APK is for Amazon; the signed AAB is for Google Play. A passing emulator or unsigned build is not a store release.

## Android distribution

- [ ] Install the debug APK on a physical Android device and record the exact build, OS and results. Use the [mobile QA checklist](mobile-qa-checklist.md) for the applicable journeys.
- [ ] Generate and verify the owner-signed AAB from the selected candidate using the [native workflow](https://github.com/takatakca/qmaps/blob/main/.github/workflows/qmaps-native.yml). The app owner's upload key belongs in the existing GitHub secrets. Do not include any secret values in the handoff.
- [ ] Run `java mobile/tools/VerifyStoreBundle.java path/to/release.aab` with JDK 17 or newer before uploading an Android bundle to Google Play or Amazon Fire OS. The verifier checks the base module and the signature of each payload against the QMAPS upload certificate. If the upload key is officially rotated, update the pinned certificate and the signed reference used in CI together.
- [ ] Record the signed artifact's SHA, digest and signing certificate. The unsigned CI AAB and debug APK are not distribution packages.
- [ ] For Google Play, verify the listing, screenshots, privacy URL, Data safety form and account deletion URL against the exact signed build.
- [ ] **Amazon Appstore — APK signé obligatoire.** Le refus reçu le 26 novembre pour la version 1.0.0 indique que l'APK soumis était signé en mode debug. Utiliser le fichier `app-release.apk` signé avec le certificat de téléversement QMAPS, jamais `app-debug.apk`. Le workflow vérifie l'empreinte via [`verify-store-apk.sh`](../mobile/tools/verify-store-apk.sh) et conserve le paquet signé.
- [ ] **Google Play — AAB signé.** Utiliser le AAB vérifié par `VerifyStoreBundle.java`; ne pas téléverser l'AAB non signé de CI.
- [ ] Pour chaque boutique, vérifier séparément les appareils pris en charge, les métadonnées et la fiche. Consigner chaque soumission ou approbation uniquement après réception de la preuve officielle.

## iOS distribution

- [ ] Select the owner's Apple team and provisioning profile for the native Xcode project once the account is active.
- [ ] Sign and archive the selected candidate, then install it on an authorized physical iPhone and record the build, OS and results. The unsigned iPhone build and simulator app are not a signed IPA.
- [ ] Complete the App Privacy details, EN/FR listing and screenshots. Record TestFlight and App Store outcomes separately.

## Store listing and account deletion

Use the public [privacy](https://qmaps.ca/privacy), [terms](https://qmaps.ca/terms), [cookies](https://qmaps.ca/cookies), [account deletion](https://qmaps.ca/account-deletion-policy) and [support policy](https://qmaps.ca/support-policy) pages. The [support page](https://qmaps.ca/support) is the public contact entry point. The official mailboxes are `support@qmaps.ca`, `privacy@qmaps.ca`, `abuse@qmaps.ca` and `business@qmaps.ca`. The [recorded receipt check](https://github.com/takatakca/qmaps/issues/41#issuecomment-7238904700) proves delivery to the mailboxes, not monitoring or response times.

- [ ] Capture EN and FR screenshots of the selected native builds. Do not substitute browser screenshots for native store screenshots.
- [ ] Check permissions, data collection and retention declarations against the actual signed candidates and published policies. Flag discrepancies for the owner.
- [ ] Verify the account deletion journey for each candidate and its documented fallback. Use isolated accounts for writes. The [deletion support workflow](account-deletion-support-workflow.md) covers operator handling.
- [ ] Record owner approval in the [final owner sign-off](final-owner-signoff.md) before submitting either app.

For web/PWA display and Add to Home Screen, use the [mobile browser production checklist](production-verification-mobile.md). Treat its result as web evidence, not native test or submission evidence.
