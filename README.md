# PianoWait 🎹

Eine kostenlose, offline-fähige **Progressive Web App (PWA)** zum Klavierüben mit lokalen Synthesia-Videos und echtem **Wait-Mode für akustische Klaviere** per Mikrofon.

Alles läuft **100 % lokal im Browser** (PC, Mac & Android). Deine Videos werden nirgends hochgeladen.

## Features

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
