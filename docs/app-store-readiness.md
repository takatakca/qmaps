# QMAPS — Native App Store Readiness

_Last reviewed: 2026-12-12_

The store candidates are the native Android and iOS applications. Android uses Kotlin, iOS uses SwiftUI, and both use the independent QMAPS API. The browser's Add to Home Screen flow is separate and does not count as a store build. The former Lovable/Bubblewrap instructions applied to the retired web-wrapper route.

## Native QA files

[Native run #66](https://github.com/takatakca/qmaps/actions/runs/48151432952) ran on 8 December from `d93e478a5ef674834ca3ffd758c64b41a214e201`. Its `mobile/` tree and `qmaps-native.yml` match main `60bd281274cde2d08bee9bf2b4596764bddc9fdf`. The application version is **1.0.0, build 4**.

The [Android job](https://github.com/takatakca/qmaps/actions/runs/48151432952/job/147779299223) built the debug APK and unsigned bundle, passed the certificate-verifier checks and installed and started the app on an emulator. The production signing step failed and skipped the signed-package upload. The [iOS job](https://github.com/takatakca/qmaps/actions/runs/48151432952/job/147779298325) passed the credential-free preflight, compiled the simulator app, produced the unsigned iPhone archive and installed and launched the app on the simulator.

| Artifact from run #66 | Size | Verified result |
|---|---:|---|
| [QMAPS-Android-test-APK](https://github.com/takatakca/qmaps/actions/runs/48151432952/artifacts/16211655644) | 953,761 bytes | Debug APK built and launched on an emulator |
| [QMAPS-Android-release-bundle-unsigned](https://github.com/takatakca/qmaps/actions/runs/48151432952/artifacts/16211775433) | 724,513 bytes | Release bundle built before signing |
| [QMAPS-Android-capture](https://github.com/takatakca/qmaps/actions/runs/48151432952/artifacts/16211162189) | 157,885 bytes | Native emulator captures |
| [QMAPS-iOS-builds](https://github.com/takatakca/qmaps/actions/runs/48151432952/artifacts/16211542448) | 1,480,042 bytes | Simulator app and unsigned device build |
| [QMAPS-iOS-unsigned-archive](https://github.com/takatakca/qmaps/actions/runs/48151432952/artifacts/16211412611) | 1,350,583 bytes | Unsigned iPhone archive with a CI receipt |

The five archives expire on **2027-03-08T20:14:25Z**. GitHub reports these SHA256 digests for the artifact archives.

- Android test APK artifact: `e8bdfb414dd66be132c44a089eb12d4bed195decf06d53917079460dc692a48b`.
- Android unsigned bundle artifact: `a32d294db00d769058a89a50c3a7b787cbe809bad8ad66b4cb2b824ca4c4c185`.
- Android capture artifact: `f725b8ad4a19ca3cef69c0c98e8f42bfa083427c3db437dc668b7cfa03690ed7`.
- iOS builds artifact: `0c7ec99f1c5fd36736e5f3d4b36acc1d877d4734cfc22b6b9e30e3090cac6e62`.
- iOS unsigned archive artifact: `921a27f63cd05ae5b3a5bc948709449b49591598b09085aa5688739fa4717ad8`.

Signed distribution packages, physical-device validation, TestFlight and store submission still require separate evidence. Historical files remain available under [RC3](https://github.com/takatakca/qmaps/releases/tag/mobile-1.0.0-rc.3) and [RC4](https://github.com/takatakca/qmaps/releases/tag/mobile-1.0.0-rc.4).

The [5 December store note](https://github.com/takatakca/qmaps/issues/17#issuecomment-7441992839) recorded Play production as inactive and Amazon submission 45154611 still using a test APK. The earlier [Play internal-test receipt](https://github.com/takatakca/qmaps/issues/17#issuecomment-7183197808) is limited to internal testers. Store consoles were not rechecked on 7 December, so these observations do not establish their current state.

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

## iOS archive and local export preparation

The native workflow now requests an unsigned Release **archive**, retaining the existing simulator and unsigned-device ZIPs. The new `QMAPS-iOS-unsigned-archive` artifact contains an xcarchive ZIP plus a JSON receipt. Its checker compares the archive app with the checked-out project's bundle/version/build, requires a device arm64 iOS executable using Apple tools, and asks `codesign` to confirm that it is unsigned. The receipt records the checked-out source SHA, Xcode version and ZIP SHA256, with distribution, physical-device and submission flags false.

The existing pull-request trigger already covers `mobile/**`; it remains unchanged. A PR runs the credential-free preflight tests and the real archive checker on macOS. Neither that CI nor an unsigned archive validates the signed export path. Run #66 completed these checks and published the unsigned archive linked above.

The separate [manual export workflow](../.github/workflows/qmaps-ios-export.yml) only accepts a dispatch from main whose full requested SHA equals the workflow's main SHA. It builds that exact checkout. It does not run on pull requests or pushes, and it has **not been dispatched as part of this preparation**.

| Existing owner material or reference | GitHub setting expected by the manual workflow |
|---|---|
| Authorized, already-existing distribution certificate/private-key P12 | Secret `QMAPS_IOS_DISTRIBUTION_P12_B64` |
| Password for that P12 | Secret `QMAPS_IOS_DISTRIBUTION_P12_PASSWORD` |
| Existing App Store provisioning profile for QMAPS | Secret `QMAPS_IOS_APP_STORE_PROFILE_B64` |
| Owner-approved Apple team | Variable `QMAPS_IOS_TEAM_ID` |
| Owner-approved distribution certificate SHA256, 64 hex characters without separators | Variable `QMAPS_IOS_DISTRIBUTION_CERT_SHA256` |

These are configuration names, not evidence that the material exists or is authorized. Do not create a new identity/profile or export a private key to complete this preparation. The owner/operator must use only already-authorized material through the established vault procedure. Missing inputs cause failure before importing a key or signing.

The preflight rejects expired, wrong-team, wildcard/wrong-bundle, development, ad hoc and enterprise profiles. It matches the selected certificate to the profile and requires a valid distribution identity/private key in a temporary keychain. An App ID prefix can differ from the team ID. These decoded metadata checks are **not authentication of Apple's CMS/DER profile**; Xcode and codesign perform the actual archive, export and signature checks.

The script uses manual provisioning, `app-store-connect` with destination `export`, and the chosen existing certificate/profile. It never enables automatic provisioning updates, creates a certificate, uploads to App Store Connect or submits a release. It checks the resulting app and IPA against the bundle/version, selected certificate and embedded profile. Only the IPA and bounded receipt are uploaded as a workflow artifact; no standalone profile, P12, keychain or signing log is uploaded. The IPA naturally includes its embedded distribution profile. Temporary material and the runner's keychain search list are cleaned up in the script; the GitHub-hosted runner is discarded at job end.

### Remaining owner-dependent verification

- [ ] Confirm the existing signing material and references through the authorized owner procedure.
- [ ] After code review and merge, explicitly run the manual workflow for the approved current main SHA and inspect its signed-export receipt. This path has not yet been exercised with a real certificate.
- [ ] Verify a physical iPhone through a separately authorized distribution route and record exact build, OS and results. An App Store export is not a general-purpose sideloadable IPA.
- [ ] Complete App Privacy details, EN/FR listing and native screenshots. Record TestFlight, App Store submission and store acceptance separately.

Implementation references: [Apple command-line archive/export](https://developer.apple.com/library/archive/technotes/tn2339/_index.html), [Apple provisioning-profile limitations](https://developer.apple.com/documentation/technotes/tn3125-inside-code-signing-provisioning-profiles), [Xcode 16 profile location](https://developer.apple.com/documentation/xcode-release-notes/xcode-16-release-notes), and [GitHub macOS signing/cleanup guidance](https://docs.github.com/en/actions/how-tos/deploy/deploy-to-third-party-platforms/sign-xcode-applications). The selected runner's Xcode must advertise the required export method.

## Store listing and account deletion

Use the public [privacy](https://qmaps.ca/privacy), [terms](https://qmaps.ca/terms), [cookies](https://qmaps.ca/cookies), [account deletion](https://qmaps.ca/account-deletion-policy) and [support policy](https://qmaps.ca/support-policy) pages. The [support page](https://qmaps.ca/support) is the public contact entry point. The official mailboxes are `support@qmaps.ca`, `privacy@qmaps.ca`, `abuse@qmaps.ca` and `business@qmaps.ca`. The [recorded receipt check](https://github.com/takatakca/qmaps/issues/41#issuecomment-7238904700) proves delivery to the mailboxes, not monitoring or response times.

- [ ] Capture EN and FR screenshots of the selected native builds. Do not substitute browser screenshots for native store screenshots.
- [ ] Check permissions, data collection and retention declarations against the actual signed candidates and published policies. Flag discrepancies for the owner.
- [ ] Verify the account deletion journey for each candidate and its documented fallback. Use isolated accounts for writes. The [deletion support workflow](account-deletion-support-workflow.md) covers operator handling.
- [ ] Record owner approval in the [final owner sign-off](final-owner-signoff.md) before submitting either app.

For web/PWA display and Add to Home Screen, use the [mobile browser production checklist](production-verification-mobile.md). Treat its result as web evidence, not native test or submission evidence.