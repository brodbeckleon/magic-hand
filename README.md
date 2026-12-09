# Magic Hand

Folien per Wischgeste vor der Laptop-Kamera wechseln, ohne zum Laptop zurückzugehen und ohne
Presenter-Klicker. Desktop-App für **macOS und Windows** (Linux experimentell); die Handerkennung
(MediaPipe) läuft vollständig auf dem Gerät.

- **Wischen statt klicken**: zügig nach links oder rechts wischen wechselt die Folie in PowerPoint,
  Keynote, Google Slides oder einem PDF-Viewer.
- **Erklärgesten werden ignoriert**: langsame, kurze oder steile Bewegungen lösen nichts aus.
- **Schwebendes Kamerabild** beim Präsentieren: zeigt, ob die Hand erkannt wird.
- **Auch ohne Gesten**: Pfeiltasten der Tastatur und ein Presenter-Klicker gehen immer, dazu «Vorherige
  Folie» und «Nächste Folie» im Menü.
- **Mehrere Vortragende**: per Handzeichen übernehmen oder automatisch nach Sprechen und Bewegung.
- **Auch auf Distanz**: hilft, wenn man weit von der Kamera entfernt steht.
- **Privat**: keine Bilder werden gespeichert oder gesendet, die App braucht kein Internet.

Ein Projekt im Modul Natural User Interfaces an der ZHAW von Léon Brodbeck, Michel Gasser,
Kaspar Streiff und Diego Esposito. Der ursprüngliche Python-Prototyp liegt unter
[`prototype/`](prototype/README.md).

---

## Installieren

> **Wichtig:** `localhost:1420` im Browser ist nur die **Vorschau der Oberfläche** für die
> Entwicklung. Dort werden Gesten erkannt, aber **keine Tasten an PowerPoint gesendet**, und das
> Kamerabild kann nicht über der Präsentation schweben. Zum Präsentieren die installierte App
> verwenden.

Die Installer gibt es unter [**Releases**](https://github.com/brodbeckleon/magic-hand/releases)
(unter *Assets*). Neuere, noch nicht veröffentlichte Stände baut GitHub bei jedem Pull Request: im
Pull Request unter **Checks → CI → Artifacts** (Anmeldung bei GitHub nötig).

### macOS (13 oder neuer)

1. Aus dem Release die `.dmg` herunterladen (Apple Silicon und Intel), öffnen und **Magic Hand** in
   den Ordner **Programme** ziehen. (Das CI-Artefakt **`magic-hand-macos-latest`** muss zuerst
   entpackt werden.)
2. Die App ist nur ad hoc signiert, nicht von Apple notarisiert: im Ordner Programme
   **Rechtsklick → Öffnen → Öffnen**.
   Meldet macOS, die App sei «beschädigt», einmal im Terminal ausführen und dann erneut öffnen:
   ```bash
   xattr -cr "/Applications/Magic Hand.app"
   ```
3. **Kamera** erlauben, wenn macOS fragt.
4. **Bedienungshilfen** erlauben: Die App zeigt dafür eine Karte. Unter *Systemeinstellungen →
   Datenschutz & Sicherheit → Bedienungshilfen* **Magic Hand** einschalten. Ohne diese
   Berechtigung kommen die Tasten nicht in PowerPoint an.

Hinweis: Die App ist ad hoc signiert. macOS bindet die Berechtigungen an genau diesen Build, deshalb
muss man Kamera und Bedienungshilfen **nach jedem Update einmal neu erlauben**. Bei den
Bedienungshilfen dazu den alten Eintrag **Magic Hand** mit «–» entfernen und neu hinzufügen.

#### macOS fragt immer wieder nach Kamera oder Bedienungshilfen

Fragt macOS auch nach dem Erlauben bei jedem Start erneut, hängt noch die Freigabe eines alten
Builds fest:

1. Magic Hand beenden.
2. Nur bei **v0.2.0**: Diese Version ist nicht als Ganzes signiert. Zuerst nachsignieren:
   ```bash
   codesign --force --deep --sign - "/Applications/Magic Hand.app"
   ```
3. Die gespeicherten Berechtigungen zurücksetzen:
   ```bash
   tccutil reset All ch.zhaw.magichand
   ```
4. **Mac neu starten.** Ohne Neustart hilft der Reset nicht, weil macOS die alte Freigabe bis dahin
   zwischenspeichert.
5. Magic Hand öffnen, Kamera und Bedienungshilfen erlauben.
6. Magic Hand einmal beenden und wieder öffnen (oder auf der Karte **Magic Hand neu starten**
   klicken). Die Bedienungshilfen gelten oft erst nach einem Neustart der App.

### Windows (10 und 11)

1. Aus dem Release den Installer (`.exe` oder `.msi`) herunterladen und starten (oder das
   CI-Artefakt **`magic-hand-windows-latest`** entpacken).
2. Warnt SmartScreen, weil die App nicht signiert ist: **Weitere Informationen → Trotzdem ausführen**.
3. Unter *Einstellungen → Datenschutz → Kamera* muss «Desktop-Apps den Zugriff erlauben» an sein.

PowerPoint nicht «als Administrator» starten, sonst lässt Windows keine Tastendrücke anderer Apps zu.

### Linux (experimentell)

Für Linux gibt es ein `.AppImage` (läuft ohne Installation) und ein `.deb` (Ubuntu, Debian), gebaut
auf Ubuntu 22.04. Die Linux-Version ist **nicht auf echter Hardware getestet**, nur automatisch unter
Xvfb.

1. **AppImage:** herunterladen, ausführbar machen (`chmod +x "Magic Hand_<Version>_amd64.AppImage"`)
   und starten. GStreamer für die Kamera ist enthalten.
   **`.deb`:** `sudo apt install "./Magic Hand_<Version>_amd64.deb"` (installiert auch WebKitGTK und
   die GStreamer-Plugins für die Kamera).
2. In einer **X11-Sitzung** anmelden (Ubuntu: beim Anmelden unten rechts «Ubuntu on Xorg»). Unter
   **Wayland** lässt das System keine Tastendrücke an andere Apps zu: Gesten und Folientasten werden
   erkannt, die Präsentation erhält die Tasten aber nicht.

Einschränkungen gegenüber macOS und Windows:
- Die Warnung «Tasten gehen an: …» gibt es nicht (Linux sagt der App nicht, welche App vorne ist).
- Ob die Leiste über einer Vollbild-Präsentation bleibt, hängt vom Desktop ab; unter Wayland oft nicht.
- Das Symbol im Infobereich braucht unter GNOME die AppIndicator-Erweiterung (bei Ubuntu dabei).
- Wie überall ist eine echte Grafikkarte nötig; Software-Rendering lehnt Magic Hand ab.

---

## Bedienung

### Erster Start

Beim ersten Start führt eine kurze Einrichtung durch die Grundlagen. Jeder Schritt lässt sich
überspringen:

1. **Richtung wählen**: beide Richtungen ausprobieren und festlegen, ob «nach links wischen»
   oder «nach rechts wischen» die nächste Folie bedeutet.
2. **Präsentationsbereich**: Magic Hand schlägt einen Bereich um dich vor. Nur dort wird
   analysiert, das Publikum ausserhalb nicht. Der Rahmen lässt sich mit der Maus oder den
   Pfeiltasten anpassen.
3. **Hand ruhig halten**: ca. 1 Sekunde, bis der Ring voll ist. Erst danach sind Gesten aktiv;
   vorher wechselt nie eine Folie. Bis dahin steht dort «Gesten sind aus» mit einem
   Fortschrittsbalken, danach bestätigt **«Gesten sind jetzt aktiv»** den Abschluss.

Jeder Schritt sagt in einem Satz, **warum** er nötig ist und **was danach** kommt. Wer wischt,
bevor die Gesten aktiv sind, bekommt einen Hinweis, wie man sie aktiviert (Hand ruhig halten oder
**Kalibrieren**), statt dass einfach nichts passiert.

### Präsentieren

1. Präsentation öffnen und die Bildschirmpräsentation starten.
2. In Magic Hand die Hand kurz ruhig halten (falls noch nicht geschehen), dann **Präsentieren**
   klicken. Das Fenster wird zu einem **schwebenden Kamerabild** über der Präsentation und gibt
   den Fokus an die Präsentation zurück. Es lässt sich am Kamerabild verschieben.
3. **Wischen**:
   - zügig in die gewählte Richtung: **nächste Folie**
   - in die andere Richtung: **vorherige Folie**
   - die Hand danach einfach zurückführen: das löst nichts aus (Rückholzeit 1 s)

Eine Bewegung zählt als Wischgeste, wenn sie **weit genug** ist (ca. 2.5 Handlängen,
unabhängig vom Abstand zur Kamera), **schnell genug** (innerhalb von 0.5 s) und **eher
waagrecht** (höchstens 45° geneigt). Die Handform spielt keine Rolle.

Links in der Leiste zeigt ein farbiges Symbol mit Text den **Zustand auf einen Blick** (nie nur
über die Farbe):

| Symbol | Text | Bedeutung |
|--------|------|-----------|
| gelb, Hand | «Hand ruhig halten» | Gesten noch nicht aktiv: Hand ca. 1 s ruhig halten |
| türkiser Ring, Haken | «Bereit» | Gesten aktiv, gerade keine Hand im Bild |
| grün, Hand | «Bereit» · «Hand erkannt» | Gesten aktiv, Hand wird erkannt |
| grau, Pause | «Pausiert» | Kamera aus; Pfeiltasten und Klicker funktionieren weiter |
| gelb, Warndreieck, gelber Rahmen | **«Tasten gehen an: …»** | Eine andere App ist im Vordergrund: **in die Präsentation klicken** |

#### Ohne Gesten präsentieren

Die Folien lassen sich jederzeit auch ohne Gesten wechseln, z.B. wenn die Erkennung im Raum
nicht zuverlässig ist:

- **Pfeiltasten der Tastatur** oder ein **Presenter-Klicker**: Sie gehen direkt an die
  Präsentation, an Magic Hand vorbei, und funktionieren deshalb immer, auch **in der Pause**,
  **bevor eine Hand kalibriert ist** und bei **ausgeblendeter Leiste**.
- **«Vorherige Folie» / «Nächste Folie» im Menü des Magic-Hand-Symbols** (Menüleiste bzw.
  Infobereich). Sie senden dieselben Tasten wie eine Wischgeste (Einstellung **Gesendete Tasten**:
  Pfeiltasten oder Bild auf/ab).

Die Leiste selbst hat seit 0.3.6 keine Folientasten mehr: Unter macOS nahm ein Klick darauf der
Präsentation den Fokus, statt die Folie zu wechseln.

Die Leiste hat diese Tasten:

| Taste | Was sie macht |
|-------|---------------|
| **Pause** / **Fortsetzen** | Kamera aus bzw. wieder an |
| **Ausblenden** (Auge) | Leiste unsichtbar und durchklickbar, Gesten laufen weiter |
| **Fenster öffnen** | Zurück zum normalen Fenster |
| **Beenden** | Schaltet die Kamera aus und beendet Magic Hand |

Alle Tasten der Leiste sind per Tastatur erreichbar (Tab, dann Enter oder Leertaste) und haben
eine Beschriftung für Screenreader.
Ausgeblendet ist über der Präsentation nichts mehr zu sehen und Klicks gehen durch, die Gesten
funktionieren aber weiter. Ein Klick auf das Magic-Hand-Symbol in der Menüleiste bzw. im
Infobereich (oder dessen Menüpunkt «Leiste einblenden») zeigt die Leiste wieder. In den
Einstellungen lässt sich wählen, dass das Präsentieren gleich mit ausgeblendeter Leiste beginnt.

Um Akku und Lüfter zu schonen, wertet Magic Hand nur dann jedes Kamerabild aus, wenn eine Hand im
Bild ist (und 1.5 s danach). Steht jemand ohne erhobene Hand da, sind es 15 Bilder pro Sekunde, ist
seit 5 Sekunden niemand im Bild, 5. Eine Wischgeste geht dadurch nicht verloren: Sobald eine Hand
erscheint, wird wieder jedes Bild ausgewertet.

### Pause

- **⌘⌥P** (macOS) bzw. **Ctrl+Alt+P** (Windows) pausiert und setzt fort, auch während die
  Präsentation im Vordergrund ist.
- Alternativ über die Pause-Taste im schwebenden Fenster oder das Symbol in der Menüleiste bzw.
  im Infobereich.
- In der Pause ist die **Kamera aus**. Ist länger niemand im Bild (Standard: 10 Minuten),
  schaltet sie sich selbst aus.

### Die drei Knöpfe

| Knopf | Was er macht |
|-------|--------------|
| **Kalibrieren** | Geführter Ablauf: Licht- und Abstandsprüfung, Präsentationsbereich, Hand ruhig halten, dann je 3 Übungswischer in zwei getrennten Schritten (zuerst «Nächste Folie», dann «Vorherige Folie»; das Zurückführen der Hand zählt nicht). Jeder aufgezeichnete Wischer lässt sich löschen und wiederholen. Dann etwa 20 Sekunden reden wie beim Präsentieren (Hände wie immer bewegen, nicht wischen); die Zeit läuft nur, solange eine Hand im Bild ist. Danach schlägt Magic Hand auf dich abgestimmte Werte vor (Weite, Dauer, Winkel). Hätte das Reden mit diesen Werten Folien gewechselt, legt Magic Hand ein Mindesttempo, eine längere Mindestweite oder eine Mindest-Geradheit fest, und zwar zwischen deinen Redegesten und deinen Wischern: Alle Übungswischer zählen weiterhin. Sehen manche Redegesten genau wie die Wischer aus, sagt die Zusammenfassung das. Bei mehreren Vortragenden kann über «Weitere Person üben lassen» jede Person nacheinander üben (bis 4): Die Werte reichen dann für alle (kürzeste Weite, längste Dauer, steilster Winkel), und einzelne Personen lassen sich wieder entfernen. |
| **Hilfe** | Erste Schritte mit Animationen, **«Jetzt ausprobieren»** (zeigt live, was erkannt wurde, ohne Tasten zu senden), Probleme lösen, Datenschutz. |
| **Einstellungen** | Siehe unten. |

### Einstellungen

| Bereich | Möglichkeiten |
|---------|---------------|
| Gesten | Bevorzugte Hand (links / beide / rechts), Wischrichtung, Empfindlichkeit (Ruhig ~37° · Normal 45° · Empfindlich ~52°), nur mit offener Hand (gestreckte Finger, egal wie die Hand gedreht ist; Standard: an) |
| Vortragende | Erkannte Personen (Standard: nur ich; 2, 3 oder 4 für mehrere Vortragende; weniger ist schneller), per Handzeichen oder automatisch: sprechende Person, aktivste Person oder beides |
| Kamera | Kamera, Auflösung, Hilfe auf Distanz |
| Präsentation | Gesendete Tasten (Pfeiltasten oder Bild auf/ab), Kamerabild beim Präsentieren (aus / klein / gross), Leiste beim Start des Präsentierens (zeigen / ausgeblendet), Ton beim Folienwechsel, Kamera bei Abwesenheit ausschalten |
| Sprache | System, Deutsch, English |
| Datenschutz | Alle gespeicherten Daten löschen |

### Mehrere Vortragende

Standardmässig folgt Magic Hand **nur einer Person** (der, die der Kamera am nächsten steht).
Für mehrere Vortragende in den Einstellungen **Erkannte Personen** auf 2, 3 oder 4 stellen.

Sind dann mehrere Personen im Bild, darf immer nur eine Person die Folien wechseln. Sie ist im
Kamerabild markiert, die anderen sind abgedunkelt.

- **Per Handzeichen** (Standard): Wer übernehmen will, hält die **offene Hand mit den Fingern
  nach oben ca. 1 Sekunde still**, auf beliebiger Höhe (vor der Brust genügt), bis der orange
  Ring voll ist.
- **Automatisch**: Magic Hand gibt das Wort der **sprechenden Person** (Mundbewegung), der
  **aktivsten Person** (Bewegung) oder nach **beidem**. Das Handzeichen übersteuert jederzeit.
- Mit **Erkannte Personen: Nur ich** (Standard) folgt Magic Hand nur der Person, die der Kamera
  am nächsten steht, und rechnet weniger.
- Es wird nie mitten in einer Wischgeste gewechselt. Wer kurz aus dem Bild geht, behält das
  Wort 3 Sekunden. Danach hat niemand das Wort, bis jemand wischt: Die erste Wischgeste gibt
  das Wort und wechselt die Folie (auch für die zurückkehrende Person).

### Tastenkürzel im Fenster

| Taste | Funktion |
|-------|----------|
| `P` | Pause / Fortsetzen |
| `K` | Neu kalibrieren (Hand ruhig halten) |
| `Tab`, dann `Enter` / `Leertaste` | In der Leiste: **Vorherige Folie** / **Nächste Folie** (und die übrigen Tasten) auslösen |
| `M` / `F` | Verpasste Geste bzw. Fehlauslösung im Protokoll vermerken |
| `Esc` | Einstellungen, Hilfe oder Assistent schliessen |
| `Ctrl/⌘ + Shift + D` | Entwicklerwerkzeuge ein-/ausblenden |

---

## Datenschutz

- Kamerabilder werden **nur im Arbeitsspeicher** verarbeitet und sofort verworfen. Es werden
  **keine Bilder, Videos oder Handdaten gespeichert oder gesendet**.
- Die App baut **keine Internetverbindung** auf. Die Erkennungsmodelle sind in der App enthalten.
- Gespeichert werden nur die Einstellungen und die Kalibrierung (`settings.json`). Löschen unter
  *Einstellungen → Datenschutz*.
- Die Kamera läuft nur, solange die Gestensteuerung aktiv ist.
- Analysiert wird nur der kalibrierte Präsentationsbereich, nicht das Publikum.

---

## Probleme lösen

| Problem | Lösung |
|---------|--------|
| Folie wechselt nicht | Zeigt die Leiste «Tasten gehen an: …», in die Präsentation klicken (sie muss im Vordergrund sein). Unter macOS die Berechtigung Bedienungshilfen prüfen. |
| Gesten funktionieren im Raum nicht (Licht, Abstand) | Folien mit **←** / **→** in der Leiste oder im Menü des Magic-Hand-Symbols wechseln; geht auch in der Pause. |
| Kamera startet nicht | Kamerazugriff in den Systemeinstellungen erlauben; andere Apps schliessen, die die Kamera nutzen (Teams, Zoom). |
| macOS fragt immer wieder nach Berechtigungen | Siehe [macOS fragt immer wieder nach Kamera oder Bedienungshilfen](#macos-fragt-immer-wieder-nach-kamera-oder-bedienungshilfen). |
| Wechselt zu oft | **Kalibrieren** und beim Schritt «Reden wie beim Präsentieren» normal reden: Magic Hand stellt die Grenzen dann zwischen deine Redegesten und deine Wischer. Oder Empfindlichkeit «Ruhig» oder eine bevorzugte Hand wählen; die andere Hand kann dann frei gestikulieren. |
| Wischen wird nicht erkannt | Zügiger und weiter wischen, Licht von vorne. Auf Distanz hilft die Auflösung «Hoch». Oder **Kalibrieren**. |
| App ist langsam | Auflösung «Niedrig» wählen. |

Mehr in der App unter **Hilfe → Probleme lösen**.

---

## Anforderungen (MHR01–08)

| ID | Anforderung | Umsetzung | Geprüft durch |
|----|-------------|-----------|---------------|
| MHR01 | Kalibrierung vor dem ersten Folienwechsel | Hand ruhig halten (oder Handzeichen) schaltet Gesten frei; Präsentationsbereich | Property-Test, e2e |
| MHR02 | Erkennung an verschiedenen Positionen | Positionsunabhängige Erkennung im ganzen Bereich | Property-Test (Translation), manuell |
| MHR03 | Erkennung auf Distanz | Strecke in Handlängen; Handsuche am Handgelenk und Armbewegung bei grossem Abstand | Property-Test (Skalierung), Pipeline-Tests, manuell |
| MHR04 | Niedrige Auflösung | Wie MHR03, Auflösung 320×240 wählbar | Property-Test, manuell |
| MHR05 | Mehrere Vortragende | Personen-Tracking, Handzeichen, automatische Sprecherwahl | Unit-, Pipeline- und e2e-Tests, manuell |
| MHR06 | Verzögerung < 0.5 s | Analyse im Hintergrund-Thread; Messwerte p50/p95 in den Entwicklerwerkzeugen | Studienmodus, Handyvideo (manuell) |
| MHR07 | Erklärgesten unterscheiden | Mindestweite, Mindesttempo, Winkel, Rückholzeit, Ausholbewegung (Wischen kurz zurückgehalten: kehrt die Hand sofort schneller um, zählt nur die zweite Geste), bevorzugte Hand; beim Kalibrieren Spitzentempo, Weite und Geradheit zwischen Redegesten und Übungswischer gelegt | Golden- und Property-Tests, Unit- und e2e-Tests (Reden), Studienmodus |
| MHR08 | Datenschutz | Nur lokal, keine Speicherung, kein Netzwerk, Kamera aus in der Pause | e2e prüft null Netzwerkanfragen, CI-Bundle-Prüfung |

Das manuelle Testprotokoll steht in [docs/testing.md](docs/testing.md).

---

## Entwicklung

Voraussetzungen: Node 22, pnpm 9, Rust (stable). macOS: Xcode Command Line Tools. Linux: die
[Tauri-Systempakete](https://v2.tauri.app/start/prerequisites/).

```bash
pnpm install
pnpm assets        # lädt die MediaPipe-Modelle (SHA-256 geprüft) und kopiert die wasm-Runtime
pnpm tauri dev     # App starten (mit Tastendrücken und schwebendem Fenster)
pnpm dev           # nur die Oberfläche im Browser (localhost:1420, ohne Tastendrücke)
```

| Befehl | Zweck |
|--------|-------|
| `pnpm test` | Unit-Tests (Vitest), inkl. Golden-Tests gegen den Python-Prototyp |
| `pnpm e2e` | Oberflächentests in Chromium und WebKit (Playwright, Fake-Kamera) |
| `E2E_PROD=1 pnpm e2e` | Dieselben Tests gegen den Produktions-Build |
| `pnpm lint` / `pnpm typecheck` | ESLint / TypeScript |
| `pnpm check-bundle` | Prüft, dass der Build keine Telemetrie- oder CDN-Adressen enthält |
| `pnpm replay <datei>` | Entwickler-Aufnahme abspielen und mit der Live-Sitzung vergleichen |
| `pnpm bench` | Rechenaufwand messen: ausgewertete Bilder, Modellzeit, Hauptthread und CPU pro Szene (niemand, Person, Wischen), im Fenster und in der Leiste |
| `pnpm tauri build` | Installer bauen (DMG bzw. NSIS/MSI) |
| `python3 prototype/tools/gen_golden.py` | Golden-Fixtures aus dem Prototyp neu erzeugen |

CI prüft jeden Pull Request: Lint, Typen, Unit- und Oberflächentests (Chromium und WebKit, Dev
und Produktion), Golden-Fixtures, Builds für macOS (Universal, mit Prüfung der Signatur) und
Windows sowie einen Rauchtest der echten App unter Linux (`tests/native/smoke.ts`).

Weitere Dokumentation:

- [docs/testing.md](docs/testing.md): Testen, Entwicklerwerkzeuge (Messwerte, Parameter,
  Aufnahmen, Studienmodus) und das manuelle Protokoll
- [docs/release.md](docs/release.md): Signieren, Notarisieren, Verteilen

### Projektaufbau

| Ordner | Inhalt |
|--------|--------|
| `src/core/` | Reine Gestenlogik ohne DOM/React/Tauri: Wischerkennung, Tracking, Sprecherwahl, Kalibrierung, Aufnahmen. Deterministisch (Zeit wird übergeben), damit Aufnahmen exakt wiedergegeben werden können. |
| `src/vision/` | Kamera, MediaPipe-Modelle, Analyse im Worker (oder im Hauptthread, wo nötig) |
| `src/app/` | Oberfläche (React, SVG-Overlays), Assistenten, Hinweise, Entwicklerwerkzeuge |
| `src/platform/` | Dünne Wrapper um die Tauri-Befehle; Netzwerksperre |
| `src/i18n/` | Texte Deutsch und Englisch |
| `src-tauri/` | Rust: Tastendrücke, Berechtigungen, Fenster und schwebende Leiste, Menüleiste, Kurzbefehl |
| `tests/` | Unit-, Oberflächen- und native Tests; Golden-Fixtures und Aufnahmen |
| `prototype/` | Python-Prototyp (Referenz für die Gestenlogik) |
| `assets/` | App-Symbol (SVG-Quelle) |
