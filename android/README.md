# Android-App (Trusted Web Activity)

Die Android-App ist **keine zweite App**, sondern ein dünner Rahmen um https://statsfinity.com:
Sie startet die Website in Chrome im Vollbild (ohne Adressleiste), mit eigenem Icon im
App-Drawer. Jede Änderung an der Website ist damit sofort auch in der App - die APK muss
nur neu gebaut werden, wenn sich Name, Icon, Farbe oder Adresse ändern.

- Paketname: `com.statsfinity.app`
- Gegenstück auf der Website: `public/.well-known/assetlinks.json` (SHA-256 des Signaturschlüssels).
  Nur wenn die Datei live auf statsfinity.com liegt **und** zum Schlüssel passt, verschwindet die
  Adressleiste. Sonst läuft die App trotzdem, zeigt aber oben eine Leiste mit der Adresse.
- Links auf statsfinity.com (z. B. QR-Codes `?deck=…`) öffnen auf Android direkt die App.

## Signaturschlüssel

Liegt **nicht** im Repo (`android/signing/` ist ignoriert). Ohne denselben Schlüssel lässt sich
eine installierte App nicht aktualisieren und `assetlinks.json` passt nicht mehr - also gut
aufheben. Wechselt der Schlüssel, muss der neue Fingerabdruck in `assetlinks.json`:

```bash
keytool -list -v -keystore statsfinity-release.jks -alias statsfinity | grep SHA256
```

## Bauen

Braucht JDK 17+ und das Android-SDK (Platform 35, Build-Tools 35), Pfad in `android/local.properties`
(`sdk.dir=…`).

```bash
cd android
STATSFINITY_KEYSTORE=/pfad/statsfinity-release.jks STATSFINITY_KEYSTORE_PASSWORD=… gradle assembleRelease
```

Ergebnis: `android/app/build/outputs/apk/release/app-release.apk`. Für jede neue Fassung
`versionCode` in `app/build.gradle` um eins erhöhen. Für den Play Store statt der APK
`gradle bundleRelease` (`.aab`).
