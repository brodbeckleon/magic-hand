# Testen

## Automatisch

| Befehl | Was |
|--------|-----|
| `pnpm test` | Vitest: Gestenlogik (Golden-Tests gegen den Python-Prototyp, Property-Tests), Tracker, CSV, Übersetzungen |
| `pnpm e2e` | Playwright: echte Oberfläche mit Fake-Kamera; synthetische Handbewegungen laufen durch die ganze App |
| `pnpm bench` | Rechenaufwand in headless Chromium (CPU-Delegate, Fake-Kamera mit 30 fps): ausgewertete / übersprungene / verworfene Bilder, Modellzeit, Hauptthread-Zeiten und CPU der Chromium-Prozesse, je Szene (niemand, Person ohne Hand, Wischen) im Fenster und in der Leiste. `--pin full` wertet jedes Bild aus (wie vor der adaptiven Rate). |
| `cargo test` (in `src-tauri/`) | Rust: Tastenzuordnung |
| `python3 prototype/tools/gen_golden.py` | Erzeugt die Golden-Fixtures neu aus dem **unveränderten** Prototyp. CI prüft, dass sie aktuell sind. |

`E2E_PROD=1 pnpm e2e` führt dieselben Tests gegen einen Produktions-Build aus (Worker, wasm-Laden wie
ausgeliefert).

Die Oberflächentests laufen in **Chromium und WebKit** (WebKit ist die Engine der macOS-App). In
WebKit ersetzt ein Canvas-Stream die Kamera.

**Native App (Linux)**: `tests/native/smoke.ts` startet die echte App unter Xvfb und steuert sie
über `tauri-driver`: Rust-Befehle, `settings.json` auf der Festplatte, Präsentationsleiste und echte
Tastendrücke (enigo → X11). Läuft in CI (Job `native-linux`). Lokal:

```bash
pnpm tauri build --debug --no-bundle
Xvfb :99 & DISPLAY=:99 tauri-driver &
DISPLAY=:99 pnpm exec tsx tests/native/smoke.ts src-tauri/target/debug/magic-hand
```

Die e2e-Tests starten Vite im Modus `e2e`. Nur in diesem Modus gibt es `window.__magicHand`
(Testzugriff). Produktionsbuilds enthalten diesen Code nicht.

## Manuell (vor jedem Meilenstein-Abschluss, auf macOS und Windows)

Vorbereitung: Protokoll leeren (App neu starten), Präsentation mit ≥ 30 Folien öffnen.
Ergebnisse mit `e` als CSV exportieren und der Abgabe beilegen.

### Seitenerkennung (einmalig pro Plattform)

MediaPipe nimmt an, dass das Bild gespiegelt ist; wir geben es ungespiegelt hinein
(`HANDEDNESS_SWAP` in `src/vision/landmarkers.ts`).

1. Einstellungen → Bevorzugte Hand: **Rechts**.
2. Nur die **rechte** Hand heben und wischen → Folie wechselt, Skelett ist farbig.
3. Nur die **linke** Hand heben → Skelett grau, keine Auslösung.

Ist es umgekehrt, `HANDEDNESS_SWAP` umstellen.

### Anforderungen

| ID | Ablauf | Bestanden wenn |
|----|--------|----------------|
| MHR01 | App starten, ohne die Hand ruhig zu halten 10× wischen | 0 Tastendrücke |
| MHR02 | An 5 Positionen im Bild (links, rechts, Mitte, nah, fern) je 10 Wischgesten | ≥ 90 % ausgelöst |
| MHR03 | Je 20 Wischgesten pro Richtung auf 3 m und 4 m Abstand | ≥ 90 % bzw. ≥ 80 % |
| MHR04 | Auflösung 320×240 einstellen, 40 Wischgesten | ≥ 85 % |
| MHR05 | 2–3 Personen, 10 Übergaben (offene Hand, Finger nach oben, 1 s still; auch vor der Brust) | Übergabe < 2 s, 0 Tasten von Nicht-Sprechenden |
| MHR06 | Mit 240-fps-Handyvideo 20 Wischgesten filmen: Ende der Handbewegung bis Folienwechsel | p95 < 500 ms |
| MHR07 | 3 Minuten frei erklären, mit Händen gestikulieren | ≤ 1 Fehlauslösung |
| MHR07 (Kalibrieren) | **Kalibrieren** mit Übungswischern und 20 s Reden, «Übernehmen»; danach 3 Minuten frei erklären, dann 20 Wischgesten | ≤ 1 Fehlauslösung und ≥ 90 % der Wischer ausgelöst; Zusammenfassung notieren (Mindesttempo, Geradheit, «x von y» bei Überschneidung) |
| MHR08 | Netzwerkmonitor (Little Snitch / Wireshark), Dateizugriffe (fs_usage / ProcMon), Kamera-LED in Pause | 0 Verbindungen; nur `settings.json` geschrieben; LED aus |

`reaktion_ms` im Protokoll misst vom Beginn der Wischbewegung bis zum Tastendruck und enthält
damit die Dauer der Geste selbst. Für MHR06 zählt deshalb die Videomessung.

## Entwicklerwerkzeuge

Ein- und ausblenden mit **Ctrl/⌘ + Shift + D**. Danach gibt es links ein Panel und in den
Einstellungen den Abschnitt «Entwickler».

| Reiter | Inhalt |
|--------|--------|
| Messwerte | fps, Zeit des Handmodells, Bild→Ergebnis; Verzögerung `detect` (Schwellenbild → Taste) und `reaktion` (Bewegungsbeginn → Taste) als p50/p95; Rechenwerk, Worker, ausgelassene Bilder |
| Parameter | Jeder Parameter der Wischerkennung als Schieberegler, live wirksam |
| Aufnahme | Testsitzungen aufzeichnen und wieder abspielen |

### Aufnahmen

- Es werden **nur Handpunkte und Körperpunkte (Koordinaten)** gespeichert, nie Bilder (MHR08).
  Trotzdem nur mit Einverständnis aller Personen im Bild aufnehmen (Häkchen ist Pflicht).
- Während der Aufnahme: roter **REC**-Hinweis, auch in der Präsentationsleiste. Automatischer Stopp
  nach 30 Minuten. Mit `m`/`f` markierte verpasste Gesten und Fehlauslösungen landen in der Datei.
- Format: `magic_hand_<datum>.jsonl.gz` (JSON-Zeilen: Kopf mit Einstellungen und Bereich, Bilder,
  Parameteränderungen, Markierungen, live erkannte Ereignisse).
- **Abspielen in der App**: Reiter Aufnahme → «Aufnahme abspielen». Es werden keine Tasten gesendet;
  am Ende zeigt die App, ob dieselben Ereignisse wie live erkannt wurden.
- **Ohne App**:

  ```bash
  pnpm replay aufnahme.jsonl.gz                       # Ereignisse auflisten
  pnpm replay aufnahme.jsonl.gz --check               # mit der Live-Sitzung vergleichen
  pnpm replay aufnahme.jsonl.gz --settings x.json     # "Was wäre wenn": z. B. {"swipe":{"distance":3}}
  pnpm replay aufnahme.jsonl.gz --governor            # mit adaptiver Bildrate (geht eine Geste verloren?)
  ```

- **Regressionstests**: Aufnahmen in `tests/fixtures/recordings/` werden in CI abgespielt und müssen
  die aufgezeichneten Ereignisse ergeben. Bitte typische Situationen ablegen (nah, 3 m, 4 m, 320×240,
  freies Erklären, 2 und 4 Personen). Ändert sich die Erkennung bewusst, die Fixtures neu aufnehmen.
