# QMAPS — Native App Store Readiness

_Last reviewed: 2026-12-07_

The store candidates are the native Android and iOS applications. Android uses Kotlin, iOS uses SwiftUI, and both use the independent QMAPS API. The browser's Add to Home Screen flow is separate and does not count as a store build. The former Lovable/Bubblewrap instructions applied to the retired web-wrapper route.

## Native QA files

The latest native run observed on 7 December at 18:58 UTC is [run #62](https://github.com/takatakca/qmaps/actions/runs/47655387613), on commit `f0ccc86698b19fd2c3ff80b899ca141cb05ce2e3`. Its mobile source tree and native workflow are unchanged in main `8e6ffa9052b4c2fbf1c9b24ef99f852c596e1396`. The application version is **1.0.0, build 4**; 62 is the workflow run number.

The [Android job](https://github.com/takatakca/qmaps/actions/runs/47655387613/job/146100515002) built the test APK and unsigned release bundle, passed certificate-verifier checks and installed/launched the app with emulator UI checks. Production signing then failed at 13:33:17 UTC on 6 December because the existing QMAPS owner upload key is not configured. The signed-package upload was skipped. The [iOS job](https://github.com/takatakca/qmaps/actions/runs/47655387613/job/146100515181) passed its model checks, simulator and unsigned iPhone builds, and simulator install/launch. That run did **not** produce an xcarchive or a signed IPA.

| Artifact from run #62 | Size | What it proves |
|---|---:|---|
| [QMAPS-Android-test-APK](https://github.com/takatakca/qmaps/actions/runs/47655387613/artifacts/15990133063) | 953,761 bytes | Debug APK built; the job installed and exercised it on an emulator |
| [QMAPS-Android-release-bundle-unsigned](https://github.com/takatakca/qmaps/actions/runs/47655387613/artifacts/15990118059) | 724,513 bytes | Release configuration compiled; bundle remains unsigned |
| [QMAPS-Android-capture](https://github.com/takatakca/qmaps/actions/runs/47655387613/artifacts/15989583682) | 154,904 bytes | Native emulator captures produced by this run |
| [QMAPS-iOS-builds](https://github.com/takatakca/qmaps/actions/runs/47655387613/artifacts/15990156904) | 1,580,016 bytes | Simulator app and unsigned device app built; simulator launched |

At that observation all four artifacts were available, with expiration **2027-03-06T13:30:38Z**. GitHub reports the following SHA256 digests for its artifact archives, not for the individual files inside:

- Android test APK artifact: `37ae4065c8e345564339fde652d941c03f926f0ed739fbc99930dc3275ac9d68`.
- Android unsigned bundle artifact: `a1b4a893080f7de03470619087b78bf90ec0a62b56ccc012a64d0726d53c8abf`.
- Android capture artifact: `1d10d30aaacdf02a77cdcf4b2b800fd097abd2c1d17e52c5c6be372536d9f9aa`.
- iOS builds artifact: `bc0d693017676842ec2276e7e853a857ed85e21077fd8e9c9a49ed532830710c`.

No owner-signed Android AAB/APK exists in this run. No physical-device installation, TestFlight result, store submission or approval follows from these artifacts. The older [RC3](https://github.com/takatakca/qmaps/releases/tag/mobile-1.0.0-rc.3) and [RC4](https://github.com/takatakca/qmaps/releases/tag/mobile-1.0.0-rc.4) releases remain historical; RC3's signed build 3 is not a current-source distribution candidate.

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

The existing pull-request trigger already covers `mobile/**`; it remains unchanged. A PR runs the credential-free preflight tests and the real archive checker on macOS. Neither that CI nor an unsigned archive validates the signed export path. The first run of this change remains pending until its exact CI receipt is recorded.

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