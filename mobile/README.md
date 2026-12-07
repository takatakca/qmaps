# Applications QMAPS

Android utilise Kotlin et les vues natives Android. iOS utilise SwiftUI. Les deux applications consultent l’API QMAPS indépendante sur `https://qmaps.ca/api/v1`. Elles permettent de chercher une fiche, gérer ses favoris, créer un compte et récupérer son accès avec son code personnel, joindre une liste d’attente et publier une actualité en tant que commerçant. Les sessions sont protégées par Android Keystore et par le trousseau iOS.

Android se construit depuis `mobile/android` avec `./gradlew assembleDebug bundleRelease`. L’APK de test est signé pour débogage. Pour le bundle de distribution signé, configurer la clé d’envoi appartenant au titulaire de l’application dans les secrets GitHub utilisés par le workflow. Conserver cette clé et son certificat pour les mises à jour.

## iOS : compilation, archive et export

Ouvrir `mobile/ios/QMAPS.xcodeproj` pour utiliser Xcode. La CI conserve l’application simulateur et l’application iPhone non signée, puis vérifie l’installation et le démarrage sur simulateur. Elle prépare aussi une archive Release non signée dans l’artefact `QMAPS-iOS-unsigned-archive`, avec un reçu SHA/version et le SHA256 du ZIP. Cette archive ne s’installe pas sur un iPhone réel et ne constitue pas un paquet de distribution.

Depuis `mobile/ios`, les tests de métadonnées et de refus sans certificat s’exécutent avec :

```sh
python3 -m unittest discover -s tools -p 'test_*.py' -v
```

Le workflow manuel `qmaps-ios-export.yml` prépare un export IPA local uniquement depuis le SHA exact de main et avec le certificat, la clé privée et le profil App Store déjà autorisés du titulaire. Il refuse les entrées absentes ou incompatibles avant la signature. Aucun profil, certificat ou clé n’est créé ; aucune soumission Apple n’est réalisée. Les contrôles de métadonnées sont un préflight : Xcode et codesign gardent la validation de la signature.

Les noms des secrets/références, les artefacts actuellement observés et les limites de preuve sont consignés dans [la préparation aux boutiques](../docs/app-store-readiness.md). La CI sans certificat ne prouve ni l’export signé, ni l’installation physique, ni l’acceptation par une boutique. Le workflow signé n’a pas été exécuté pendant cette préparation.
