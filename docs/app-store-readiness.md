# QMAPS — Native App Store Readiness

_Last reviewed: 2026-12-05_

The store candidates are the native Android and iOS applications. Android uses Kotlin, iOS uses SwiftUI, and both use the independent QMAPS API. The browser's Add to Home Screen flow is separate and does not count as a store build. The former Lovable/Bubblewrap instructions applied to the retired web-wrapper route.

## Dernière compilation native — run #49, main `f8960b59`, 5 décembre 2026

Le [workflow natif #49, tentative 2](https://github.com/takatakca/qmaps/actions/runs/47589806698/attempts/2) a réussi sur Android et iOS. Android : compilation, vérification du bundle de référence, installation et parcours émulateur réussis. iOS : compilation simulateur/iPhone et lancement simulateur réussis.

| Artefact | État | Preuve |
| --- | --- | --- |
| [APK Android de test](https://github.com/takatakca/qmaps/actions/runs/47589806698/artifacts/15962491818) | APK de débogage installable pour test, pas pour boutique | Installé et testé dans l’émulateur |
| [AAB Android](https://github.com/takatakca/qmaps/actions/runs/47589806698/artifacts/15962098469) | **Non signé — ne pas soumettre** | Configuration Release compilée; SHA-256 du fichier AAB : `5d203d39abebf5c577e1d9f521719be88805e5698734a067d475384b27a0ddc5` |
| [Captures Android](https://github.com/takatakca/qmaps/actions/runs/47589806698/artifacts/15961409754) | Captures du parcours émulateur | Générées après réussite du parcours |
| [Builds iOS](https://github.com/takatakca/qmaps/actions/runs/47589806698/artifacts/15961384136) | App simulateur + build iPhone non signé | Lancement simulateur réussi; aucun IPA signé |

Les deux tentatives Android produisent le même AAB (SHA-256 identique). La demande de signature privée build 4 a été vérifiée : SHA-256 ZIP `7a76695e593e9d3f211b21bba6349063c713c7d81a0ce79185516c11cfcb129f`; tous les fichiers de `SHA256SUMS` sont valides et son `unsigned.aab` correspond au candidat CI. Le runner GitHub confirme que la clé de téléversement du propriétaire n’est pas configurée; aucun AAB signé n’a été créé. La signature doit être produite via le service QMAPS `qmaps-signing` existant, puis le bundle final doit être revérifié avec `mobile/tools/VerifyStoreBundle.java`. La demande de signature n’est pas un artefact de distribution.

Les artefacts CI expirent le 6 mars 2027. Aucun de ces fichiers ne prouve une installation physique, une signature de boutique ou une soumission. Ne jamais envoyer l’APK debug, l’AAB non signé ou le build iPhone non signé à une boutique.

### État des boutiques (dernier reçu documenté)

- Google Play : distribution interne uniquement, configuration 6/12, production inactive.
- Amazon Appstore : soumission 45154611 à corriger; aucun accusé de réception d’un bundle signé.
- Apple : pas d’IPA signé, de TestFlight ou de fiche App Store Canada confirmé.

---

## Native QA files

The [native CI run on `2788fb0`](https://github.com/takatakca/qmaps/actions/runs/46789083029) passed on Android and iOS. Its mobile source tree and native workflow are identical to those in `7f3bd61`. Use these artifacts for the current native sources. For a candidate that changes those inputs, use a passing run for that candidate instead.

| Artifact | What it is | What CI proved |
|---|---|---|
| [QMAPS-Android-test-APK](https://github.com/takatakca/qmaps/actions/runs/46789083029/artifacts/15561900468) | Debug-signed native APK | It installed, started and ran UI checks on an emulator |
| [QMAPS-Android-release-bundle-unsigned](https://github.com/takatakca/qmaps/actions/runs/46789083029/artifacts/15561685772) | Unsigned Android App Bundle | The release configuration compiled |
| [QMAPS-iOS-builds](https://github.com/takatakca/qmaps/actions/runs/46789083029/artifacts/15560631936) | Simulator app and unsigned iPhone app | Both built, and the app started on the simulator |

These GitHub Actions artifacts expire on 2027-03-02. None proves installation on a physical device, a signed store candidate or a submission. The older [RC3](https://github.com/takatakca/qmaps/releases/tag/mobile-1.0.0-rc.3) and [RC4](https://github.com/takatakca/qmaps/releases/tag/mobile-1.0.0-rc.4) files are historical. See the [native source and build guide](https://github.com/takatakca/qmaps/tree/main/mobile).

## Android distribution

- [ ] Install the debug APK on a physical Android device and record the exact build, OS and results. Use the [mobile QA checklist](mobile-qa-checklist.md) for the applicable journeys.
- [ ] Generate and verify the owner-signed AAB from the selected candidate using the [native workflow](https://github.com/takatakca/qmaps/blob/main/.github/workflows/qmaps-native.yml). The app owner's upload key belongs in the existing GitHub secrets. Do not include any secret values in the handoff.
- [ ] Run `java mobile/tools/VerifyStoreBundle.java path/to/release.aab` with JDK 17 or newer before uploading an Android bundle to Google Play or Amazon Fire OS. The verifier checks the base module and the signature of each payload against the QMAPS upload certificate. If the upload key is officially rotated, update the pinned certificate and the signed reference used in CI together.
- [ ] Record the signed artifact's SHA, digest and signing certificate. The unsigned CI AAB and debug APK are not distribution packages.
- [ ] For Google Play, verify the listing, screenshots, privacy URL, Data safety form and account deletion URL against the exact signed build.
- [ ] For Amazon Appstore, verify the supported devices, package requirements and listing separately. Record each submission or approval only after the store returns evidence.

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
