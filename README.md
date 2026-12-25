# PianoWait 🎹

Eine kostenlose, offline-fähige **Progressive Web App (PWA)** zum Klavierüben mit lokalen Synthesia-Videos und echtem **Wait-Mode für akustische Klaviere** per Mikrofon.

Alles läuft **100 % lokal im Browser** (PC, Mac & Android). Deine Videos werden nirgends hochgeladen.

## Features

- **Direkter Noten- & MIDI-Import (`.mid`, `.musicxml`, `.mxl`)**: Lädt digitale Noten ohne Video-Scan mit 100 % exakten Tönen, Rhythmen und rechter/linker Hand – sowohl lokal im Browser als auch direkt aus `public/songs/`.
- **Live-Notenblatt & Hand-Editor**: Zeigt während des Übens ein umschaltbares Notensystem (Violinschlüssel + Bassschlüssel) und erlaubt manuelles Flippen + „Rest neu berechnen“ für linke/rechte Hand.
- **Lokaler Video-Import (`.mp4` / `.webm`)**: Keine YouTube-Lags, kein Server, frame-genaues Stoppen & Zurückspulen.
- **Schnelle Tastatur-Kalibrierung & Auto-Scan**: Rahmen über die Klaviatur im Video ziehen → PianoWait erkennt automatisch aufleuchtende Tasten (oder fallende Balken darüber), Akkorde und **linke vs. rechte Hand** anhand der Farbe.
- **Wait-Mode fürs akustische Klavier (Mikrofon)**:
  - Gezieltes *Expected-Note Matching* mit Oberton-Gewichtung (Bass, Mitte, Diskant) statt blindem Noten-Raten.
  - Automatische Stummschaltung des Video-Tons im Wait-Mode (Echo-Schutz).
  - Raumgeräusch-Kalibrierung, Empfindlichkeitsregler & Akkord-Toleranz.
- **Übungssteuerung fürs Notenpult**:
  - **`-10` Zurückspul-Button** (mit 0,6 s Vorlauf, um schwierige Zeilen direkt nochmals zu üben)
  - **`Loop 10`** (wiederholt automatisch die letzten 10 Schritte)
  - **Hand-Filter** (`Beide`, `Rechts`, `Links`), Tempo (`0.5x`–`1.0x`), manuelles Antippen auf der Mini-Klaviatur
  - **Eingebauter Demo-Song** (*Ode an die Freude*), sofort ohne Video testbar
- **Offline-Speicherung & JSON-Export**: Einmal gescannte Timelines werden lokal in IndexedDB gespeichert und lassen sich als `.json` sichern oder teilen.
- **Optionales Web MIDI**: Wenn du doch mal ein USB/Bluetooth-Keyboard anschließt, erkennt die App es automatisch zusätzlich.

## Videos am PC scannen & per GitHub aufs Handy bringen

Statt riesige `.mp4`-Dateien aufs Handy zu kopieren oder auf GitHub hochzuladen, genügt die winzige gescannte `.json`-Timeline (ca. 20–100 KB). Das Smartphone spielt sie direkt als flüssige Synthesia-Animation mit fallenden farbigen Balken ab!

1. **Am PC scannen:** Video in PianoWait laden, Tastatur kalibrieren, scannen und auf **Export** (Download-Symbol) klicken.
2. **In den Ordner legen:** Die heruntergeladene `.json`-Datei nach `public/songs/` kopieren.
3. **Pushen:**
   ```bash
   git add .
   git commit -m "Neuer Song"
   git push
   ```
   GitHub Actions baut automatisch `public/songs/index.json` neu und veröffentlicht die App. Nach ca. 1 Minute erscheint der Song auf deinem Android-Handy in der **Song-Bibliothek** und startet mit **1 Tap**.

## Lokal starten

```bash
npm install
npm run dev
```

Tests & Produktions-Build:

```bash
npm test
npm run build
```

## Als Android-App installieren (GitHub Pages)

> **Wichtig:** Android Chrome erlaubt den Mikrofonzugriff nur auf **HTTPS**-Seiten (oder `localhost`). Über GitHub Pages bekommst du automatisch kostenloses HTTPS.

1. Repo auf GitHub hochladen (`main`-Branch).
2. In GitHub unter **Settings → Pages → Source** auf **GitHub Actions** umstellen.
3. Nach dem Push baut `.github/workflows/deploy.yml` automatisch die App und veröffentlicht sie.
4. Den Link auf deinem **Android-Handy in Chrome** öffnen → Menü (`⋮`) → **„Zum Startbildschirm hinzufügen“**.

## Tipps fürs akustische Klavier

- Lege das Handy im **Querformat** aufs Notenpult (die App hält den Bildschirm automatisch wach).
- Starte zuerst den **Demo-Song**, klicke auf **Mikro an** und führe in den Mikrofon-Einstellungen einmal **Raumgeräusch kalibrieren** aus.
- Falls das Video-Scannen bei einem Video mit Händen über den Tasten Fehltreffer liefert, wechsle in der Kalibrierung auf **„Balken darüber“**.

## Tastenkürzel (PC)

| Taste | Aktion |
| :--- | :--- |
| `Leertaste` | Start / Pause (im Wait-Mode: Überspringen) |
| `R` oder `Shift + ←` | 10 Schritte zurück |
| `←` | 1 Schritt zurück |
| `→` | Überspringen |
| `L` | Loop über letzte 10 Schritte an/aus |
