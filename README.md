<p align="center"><img src="public/icon.svg" width="112" alt="FeedSpace-Icon: weißes F mit Feed-Symbol auf violettem Verlauf"></p>

<h1 align="center">FeedSpace</h1>

<p align="center">Desktop-App für <strong>Windows, macOS und Linux</strong>: ein gemeinsamer Client für <strong>Bluesky</strong>, <strong>Spark</strong> und <strong>Skylight</strong> (AT Protocol), <strong>Mastodon</strong>, <strong>Pixelfed</strong>, <strong>Misskey</strong>, <strong>Lemmy</strong>, <strong>PieFed</strong>, <strong>PeerTube</strong> und weitere <strong>ActivityPub</strong>-Server – plus <strong>RSS-, Atom- und JSON-Feeds</strong>. Alles in einem Programm, auf Wunsch in einem einzigen Feed.</p>

## Installation

FeedSpace ist ein eigenständiges Programm – kein Browser, kein Server nötig. Die aktuelle Version gibt es unter **[Releases](https://github.com/Chrisski333/FeedSpace/releases/latest)**.

| System | Datei | |
| --- | --- | --- |
| **Windows** | `FeedSpace-…-Setup.exe` | Installer für Intel/AMD und ARM (Startmenü- und Desktop-Verknüpfung) |
| | `FeedSpace-…-Portable.exe` | ohne Installation, direkt starten |
| **macOS** | `FeedSpace-…-mac-universal.dmg` | für Apple Silicon und Intel |
| **Linux** | `FeedSpace-…-linux-x86_64.AppImage` | alle Distributionen: ausführbar machen und starten (aktualisiert sich selbst) |
| | `FeedSpace-…-linux-amd64.deb` | Debian, Ubuntu, Linux Mint …: `sudo apt install ./FeedSpace-…-linux-amd64.deb` |
| | `FeedSpace-…-linux-x86_64.rpm` | Fedora: `sudo dnf install ./FeedSpace-…rpm` · openSUSE: `sudo zypper install ./FeedSpace-…rpm` |
| | `FeedSpace-…-linux-x64.pkg.tar.xz` | Arch Linux, CachyOS, Manjaro, EndeavourOS: `sudo pacman -U FeedSpace-…pkg.tar.xz` |

Die Installer werden automatisch von GitHub Actions gebaut (Workflow „Desktop-Apps bauen“). Jeder Stand auf `main` erscheint als Release `v<Version>` (Version aus `package.json`, danach fortlaufend 1.0.1, 1.0.2 …); daraus holt sich FeedSpace auch seine automatischen Updates. Aufbewahrt werden nur die aktuelle Version und die unmittelbare Vorversion – ältere Releases und Builds löscht der Workflow automatisch.

> Die Builds sind nicht mit einem kostenpflichtigen Zertifikat signiert (macOS: Ad-hoc-Signatur). Deshalb warnt das System beim ersten Start:
> - **Windows:** „Der Computer wurde durch Windows geschützt“ → *Weitere Informationen → Trotzdem ausführen*.
> - **macOS:** FeedSpace aus der DMG in „Programme“ ziehen und einmal öffnen. Erscheint „kann nicht geöffnet werden“, unter *Systemeinstellungen → Datenschutz & Sicherheit* ganz unten auf **„Trotzdem öffnen“** klicken. Alternativ im Terminal: `xattr -cr /Applications/FeedSpace.app`
>
> **Startet nicht?** Zuerst alle laufenden FeedSpace-Prozesse beenden (macOS: Aktivitätsanzeige → „FeedSpace“ suchen → beenden, oder den Mac neu starten) – FeedSpace lässt nur eine Instanz zu und übergibt neue Starts an eine bereits laufende. Voraussetzung unter macOS ist Version 12 (Monterey) oder neuer. Das Protokoll liegt unter macOS in `~/Library/Logs/FeedSpace/main.log` (im Finder mit ⇧⌘G und `~/Library/Logs/FeedSpace` öffnen), unter Windows in `%APPDATA%\FeedSpace\logs\main.log`, unter Linux in `~/.config/FeedSpace/logs/main.log`; im Programm über *Hilfe → Protokolldatei anzeigen*.

---

## Funktionen

### Konten & Netzwerke
- **Beliebig viele Konten je Netzwerk** – z. B. zwei Bluesky-, drei Mastodon- und ein Pixelfed-Konto gleichzeitig.
- **Bluesky / AT Protocol**: Anmeldung per App-Passwort (inkl. 2FA-Code), automatische PDS-Erkennung, eigene PDS möglich.
  - **Verifizierungshäkchen** für verifizierte Konten und Verifizierungsstellen (z. B. Medienhäuser) an Namen in Beiträgen, Profilen und Mitteilungen.
  - **Starterpacks**: im Profil ansehen, allen Konten mit einem Klick folgen (die Feeds werden mitgespeichert), eigene Starterpacks mit bis zu 150 Konten und drei Feeds anlegen, bearbeiten und löschen.
  - **Moderationslisten**: Listen anderer abonnieren, um alle Konten darauf stummzuschalten oder zu blockieren, eigene Moderationslisten anlegen.
  - **Antwort- und Zitier-Einstellungen nachträglich ändern** (alle, niemand, Erwähnte, Gefolgte, Follower, Listen; Zitieren erlauben) und **Antworten unter eigenen Beiträgen ausblenden** – ausgeblendete Antworten erscheinen eingeklappt am Ende des Threads.
- **Spark** (Fotos & Kurzvideos, eigene `so.sprk.*`-Lexika über den Spark-AppView, Feeds speichern) – Anmeldung wie bei Bluesky mit Handle und App-Passwort.
- **Skylight** (Kurzvideos): Skylight hat keine eigene Server-Schnittstelle, sondern speichert Videos als Bluesky-Beiträge. FeedSpace übernimmt die Feeds der Skylight-App – „Für dich“ (Skylight-Feed `en-vids`), „Folge ich“, „Stories“ (Videos der letzten 24 Stunden), „Entdecken“, „Live“ (Stream.place), Hashtags – jeweils nur mit Videos (ohne GIFs), dazu ein Video-Raster im Profil, „Mehr/Weniger davon“ für Feeds und die Skylight-Auffindbarkeit eigener Feeds.
- **Mastodon, Pixelfed, Akkoma, Pleroma, GoToSocial, Friendica, Sharkey, Iceshrimp, Hometown, glitch-soc** über die Mastodon-kompatible API: Anmeldung per OAuth (mit PKCE) oder Zugriffstoken. Die Server-Software und ihre Limits (Zeichen, Anhänge, Umfragen, Übersetzung, Zitate) werden automatisch erkannt und bei jedem Start aktualisiert.
- **Mastodon 5.0** wird vollständig unterstützt:
  - **Collections** (ab 4.6): Sammlungen empfohlener Konten im Profil ansehen, eigene anlegen, bearbeiten und löschen, Konten aufnehmen (nur mit deren Zustimmung) und die eigene Aufnahme zurückziehen; verlinkte Collections erscheinen als Karte im Beitrag, Mitteilungen „… hat dich in eine Collection aufgenommen“.
  - **Neue Profilbearbeitung** (`/api/v1/profile`): Zusatzfelder, Beschreibungen für Profilbild und Banner, Folgeanfragen, Bot-Kennzeichnung, Auffindbarkeit, Durchsuchbarkeit.
  - **Serverseitige Filter der Startseite**: Blendet ein kombinierter Feed Antworten oder Boosts aus, filtert schon der Server.
  - **Konto anlegen aus der App** über die neue OAuth-Registrierung (sofern der Server sie anbietet); die Anmeldung erzwingt die Kontoauswahl.
  - **Geplante Beiträge verwalten**: Zeitpunkt ändern oder zurückziehen.
  - **Mitteilungsanfragen**: gefilterte Mitteilungen von Fremden ansehen, annehmen oder verwerfen; Hinweis über den Mitteilungen und Einstellungen, wessen Mitteilungen angenommen, gefiltert oder ignoriert werden.
  - **Ganze Server blockieren** (serverseitig) oder **stummschalten** (nur in FeedSpace, für alle Fediverse-Konten) – über das Menü an Beiträgen und Profilen oder unter „Moderation → Server“.
  - **Ersatztexte für neue Mitteilungsarten**, die FeedSpace noch nicht kennt, Hinweise auf unbestätigte Handles, Einstellung „Inhaltswarnung standardmäßig an“, Konten, die noch auf Freischaltung warten, und Anmeldefehler mit HTTP 422.
- **Misskey** (und CherryPick u. a.) über die native Misskey-API: Anmeldung per MiAuth; MFM-Formatierung, Renotes und Zitate, Reaktionen (als Likes gezählt), Kanäle, Antennen, Listen, Favoriten, Chats.
- **Lemmy und PieFed**: Anmeldung mit Benutzername und Passwort (inkl. 2FA); Beiträge mit Titel in Communities, verschachtelte Kommentare, **Up- und Downvotes**, Communities suchen, öffnen und abonnieren, Gespeichertes, private Nachrichten. **Moderation** eigener Communities: Beiträge und Kommentare entfernen/wiederherstellen, sperren, anheften, Personen verbannen und **Meldungen** bearbeiten.
- **PeerTube**: Anmeldung mit Benutzername und Passwort; Abo-Videos, lokale/alle/angesagte Videos und Livestreams, Wiedergabe in der App (HLS), Kommentare, Bewertungen (👍/👎), „Später ansehen“ als Lesezeichen, Kanäle abonnieren, **Video-Upload** und **Livestreams starten** (Server-URL und Streamschlüssel für OBS & Co.).
- Beim Eintragen eines Servers erkennt die App die Software und wechselt bei Bedarf automatisch zum passenden Anmeldeweg.
- Jedes Konto bekommt eine **Farbe**, die seine Beiträge im gemeinsamen Feed markiert.

### Gemeinsamer Feed („Mixe“)
- **„Alles“**: Startseiten aller Konten + alle RSS-Feeds in **einem chronologischen Feed**.
- **Eigene Kombinationen**: beliebige Auswahl aus Konto-Feeds (Startseite, Lokal, Föderiert, Listen, Bluesky-Custom-Feeds, gefolgte Hashtags, Lesezeichen …) und RSS-Feeds; Filter für Reposts, Antworten und „nur Medien“.
- **Einzelne Konten** als eigene Tabs – wie die Feed-Tabs bei Bluesky. Die Reihenfolge der Tabs auf der Startseite und der Konten in der Seitenleiste lässt sich per **Drag-and-Drop** ändern.
- Korrekte Sortierung über Seitengrenzen hinweg (K-Wege-Merge), **Duplikate** über mehrere Konten werden zusammengefasst, Fehler einzelner Quellen blockieren den Rest nicht, Hinweis auf **neue Beiträge**.

### Lesen & Interagieren
- Threads mit Verbindungslinien, Likes/Favoriten, Reposts/Boosts, **Zitate**, Lesezeichen, Antworten, Teilen, Löschen, Bearbeiten (Mastodon), Anpinnen, Unterhaltungen stummschalten, Übersetzen, Melden.
- „Mit anderem Konto öffnen“: einen Beitrag oder ein Profil mit einem anderen eigenen Konto ansehen und darauf reagieren.
- **Lesestand**: Startseite und Feeds merken sich, bis wohin du gelesen hast („7 neue Beiträge seit deinem letzten Besuch“, Markierung „Bis hierhin gelesen“, „Zum Lesestand“); bei Mastodon wird der Stand mit dem Server abgeglichen.
- **Startseite neu laden**: Ein erneuter Klick auf „Startseite“ (oder die Taste „.“) lädt neue Beiträge und springt nach oben.
- **Antworten mit Kontext**: Über einer Antwort steht – mit einer Linie verbunden – der Beitrag, auf den sie sich bezieht, bei längeren Threads auch der Anfang mit „Thread ansehen“. Threads, die eine Person fortsetzt, sind nummeriert („2/5“). Beiträge, die so schon als Kontext erscheinen, werden nicht noch einmal einzeln gezeigt.
- **Inhaltswarnungen** (Mastodon) und **Labels** (Bluesky) mit verschleierten Medien, Mastodon-Filter (ausblenden/warnen), Custom-Emojis, Umfragen mit Abstimmung.
- Profile mit Banner, Feldern (inkl. verifizierter Links), Follower-Listen, Folgen/Entfolgen, Folgeanfragen, Stummschalten, Blockieren, Benachrichtigung bei neuen Beiträgen, Listen verwalten, **Profil bearbeiten**. Pixelfed-Profile als **Fotoraster**. Pixelfed-**Stories** (ansehen, beantworten, eigene veröffentlichen und löschen) über dem Feed und Pixelfed-**Sammlungen** (ansehen, anlegen, bearbeiten, Beiträge hinzufügen und entfernen).
- **Moderation & Filter** je Konto: stummgeschaltete und blockierte Konten und Server, abonnierte Moderationslisten, **Mastodon-Filter** anlegen und bearbeiten, **stummgeschaltete Wörter** und **Labeler-Abos** bei Bluesky (inkl. Einstellung je Label) – sie werden auch in FeedSpace angewendet.
- **Mitteilungen** aller Konten in einer Liste (gruppiert wie bei Bluesky), Filter „Erwähnungen“, Ungelesen-Zähler.
- **Direktnachrichten**: Bluesky-Chats, Fediverse-Unterhaltungen, Misskey-Chats und private Nachrichten bei Lemmy/PieFed (PeerTube und Spark kennen keine Direktnachrichten).
- **Suche über alle Konten gleichzeitig** oder ein einzelnes Konto (Beiträge, Personen, Hashtags, Bluesky-/Spark-Feeds, Lemmy-Communities, URLs auflösen), **Entdecken** (Trends, Vorschläge, beliebte Feeds), Hashtag-Seiten mit Folgen.

### Medien direkt in der App
- Bilder mit **Lightbox** (Wischen, Pfeiltasten, Zoom, Alternativtexte).
- **Videos** inkl. Bluesky-HLS-Streams (hls.js), Autoplay stumm im sichtbaren Bereich, GIFs/GIFV in Schleife.
- **Audio & Podcasts** im dauerhaften **Mini-Player** (läuft beim Navigieren weiter, merkt sich die Position, Geschwindigkeit, Media-Session).
- **Eingebettete Player** für YouTube (datensparsam über youtube-nocookie), Vimeo, PeerTube, Twitch, Spotify, SoundCloud, Dailymotion.

### Verfassen
- **Crossposting**: ein Beitrag an mehrere Konten und Netzwerke gleichzeitig. Zu lange Texte werden für Bluesky automatisch als **nummerierter Thread** veröffentlicht; Zeichenzähler je Konto.
- Bilder, Videos, GIFs, Audio (Mastodon) mit **Alternativtext**, Einfügen aus der Zwischenablage und per Drag & Drop.
- Mastodon: Sichtbarkeit, Inhaltswarnung, sensible Medien, **Umfragen**, Sprache, **Planen**, Zitier-Erlaubnis, Bearbeiten.
- Bluesky: **Link-Vorschaukarten**, Inhaltslabels, **wer darf antworten** (Threadgate), Zitieren verbieten (Postgate), Video-Upload über den Bluesky-Videodienst.
- Autovervollständigung für @Erwähnungen (und #Hashtags auf Mastodon-Servern), Emoji-Auswahl inkl. Server-Emojis, Entwürfe werden gesichert.

### RSS
- **RSS-Konten**: RSS-Feeds werden wie andere Konten hinzugefügt („Konto hinzufügen → RSS-Konto“), frei benannt, sortiert und entfernt. Mehrere Konten halten Ordnung – etwa eines für Nachrichten und eines für Sport; jedes erscheint als eigener Reiter, als Spalte und in kombinierten Feeds.
- **Vordatierte Einträge** (Datum in der Zukunft) stehen dort im Feed, wo FeedSpace sie entdeckt hat, und rutschen erst an ihre Datumsstelle, wenn das Datum erreicht ist – sie drängeln sich also nicht dauerhaft nach oben.
- **Neu datierte und überarbeitete Einträge**: Setzt ein Feed nur das Datum eines bekannten Eintrags neu (etwa auf den Abrufzeitpunkt), bleibt der Eintrag an seiner Stelle. Wird er dagegen deutlich überarbeitet – neuer Titel oder spürbar geänderter Text, erkannt über einen kleinen Fingerabdruck –, rückt er als „Artikel überarbeitet“ wieder nach oben (höchstens einmal pro Stunde, z. B. bei Livetickern) und gilt wieder als ungelesen; das ursprüngliche Datum bleibt sichtbar. Tippfehlerkorrekturen lösen das nicht aus. Einträge ohne Datum stehen dort, wo sie entdeckt wurden. Deutsche Datumsangaben („Sa, 12 Dez 2026 … MEZ“) werden erkannt.
- **Einstellungen je RSS-Konto** (Menü des Kontos → „Einstellungen …“): Reihenfolge **nach Datum** oder **nach Empfangszeit** (neue Artikel erscheinen oben, sobald FeedSpace sie abruft – auch rückdatierte; beim ersten Abruf eines Feeds wird sein Bestand nach Datum eingeordnet) sowie **„Überarbeitete Artikel melden“** ein/aus.
- Hinweise auf nicht erreichbare Feeds lassen sich **ausblenden** (bis zum nächsten Programmstart).
- Feeds aus beliebigen Webseiten per **Autodiscovery**; bekannte Quellen wie YouTube-Kanäle, Reddit, GitHub-Releases, Bluesky- und Mastodon-Profile.
- RSS 0.9x/1.0/2.0, Atom, **JSON Feed**, Podcasts (Enclosures, iTunes), Media RSS.
- **Reader-Ansicht**, gelesen/ungelesen, Merken, **OPML-Import/-Export** (Ordner werden zu RSS-Konten), Artikel in einem Beitrag teilen.

### Desktop
- **Automatische Updates**: Die App sucht beim Start und alle 6 Stunden nach einer neuen Version. Unter Windows und Linux (AppImage) wird sie heruntergeladen, geprüft und beim Neustart installiert; unter macOS öffnet „Herunterladen“ die neue .dmg (ohne kostenpflichtige Apple-Signatur kann sich die App dort nicht selbst ersetzen). Quelle sind die GitHub-Releases dieses Repositorys – dafür muss es öffentlich sein.
- **Spaltenansicht** („Spalten“ in der Seitenleiste): beliebig viele Feeds, kombinierte Feeds und Mitteilungen nebeneinander, jede Spalte scrollt für sich; Spalten verschieben, entfernen; jede Spalte kann eigene Breite haben (Ziehgriff am rechten Rand, Pfeiltasten oder Menü im Spaltenkopf; Doppelklick auf den Griff stellt die allgemeine Breite wieder her). Spalten außerhalb des Fensters erreicht man über die Pfeile am Rand, die Bildlaufleiste, das Mausrad über den Spaltenköpfen (oder mit Umschalttaste) und Alt+←/→.
- Eigenes Programmfenster, das sich Größe und Position merkt; nur eine Instanz gleichzeitig.
- Deutsche **Menüleiste** (Datei, Bearbeiten, Gehe zu, Ansicht, Fenster, Hilfe) mit Tastenkürzeln: `Strg/⌘+N` neuer Beitrag, `Strg/⌘+1…9` Bereiche, `Strg/⌘+F` Suche, `F5` aktualisieren, `Strg/⌘+,` Einstellungen.
- **Kontextmenü** mit Rechtschreibprüfung (Deutsch/Englisch), Links im Browser öffnen, Bilder und Videos speichern.
- **Systembenachrichtigungen** bei neuen Mitteilungen und Nachrichten, **Zähler im Dock/in der Taskleiste**.
- Anmeldung bei Mastodon & Co. in einem eigenen **Anmeldefenster**.
- Alle Netzwerkzugriffe laufen direkt aus dem Programm – RSS-Feeds und Link-Vorschauen funktionieren ohne Proxy.
- Layout passt sich der Fenstergröße an (dreispaltig, Icon-Leiste, kompakte Ansicht), Farbschemata **Hell, Gedimmt, Dunkel, System**, Schriftgröße, reduzierte Bewegung.

## Eigenes Iconset & App-Icon

- `src/icons/iconset.ts` enthält über 100 eigens gezeichnete Icons im 24-px-Raster (1,9 px Linie, runde Enden), inkl. gefüllter Varianten für aktive Zustände.
- Das **App-Icon** zeigt ein weißes **F** und ein **Feed-Symbol** auf einem violetten Farbverlauf (#660066 → #990099).
- `npm run icons` exportiert alle Icons als einzelne SVG-Dateien nach `public/icons/set/`, erzeugt eine Übersicht (`public/icons/set/index.html`), die App-Icons (`public/icon.svg`, maskierbare Variante, Favicon, PNGs) sowie das Programm-Icon `build/icon.png` (1024 px), aus dem die Installer die Icons für Windows (.ico), macOS (.icns) und Linux erzeugen.

## Entwickeln & selbst bauen

Voraussetzung: [Node.js](https://nodejs.org) 22.12 oder neuer; empfohlen und für die offiziellen Builds verwendet: Node.js 26 (aktuelle LTS, siehe `.nvmrc`).

```bash
npm install
npm run dev          # startet die Desktop-App im Entwicklungsmodus (mit Hot Reload)
```

Installer für das eigene System bauen (Ergebnis im Ordner `release/`):

```bash
npm run dist
```

Gezielt für ein System: `npm run dist:win`, `npm run dist:mac` (nur auf macOS), `npm run dist:linux`. Den fertigen Build ohne Installer starten: `npm run app`.

Tests:

```bash
npm test             # Unit-Tests (Vitest)
npm run build && npm run e2e   # startet die Desktop-App mit Testdaten und erstellt Screenshots
npm run dist && npm run launch-check   # startet die fertig gepackte App und prüft, dass das Fenster erscheint
```

## Hinweise

- **Bluesky-Anmeldung**: Bitte ein **App-Passwort** verwenden (Einstellungen → Datenschutz und Sicherheit → App-Passwörter). Für Chats muss beim Erstellen „Zugriff auf Direktnachrichten“ aktiviert sein.
- **Fediverse-Anmeldung** öffnet die Anmeldeseite deines Servers in einem eigenen Fenster; die App registriert sich dort automatisch als „FeedSpace“. Alternativ kann ein Zugriffstoken (Rechte `read write follow push`) eingetragen werden.
- **Datenhaltung**: Konten, Zugangsdaten, Feeds und Einstellungen liegen ausschließlich lokal im Benutzerprofil des Programms.
- **Lemmy, PieFed und PeerTube** haben keine App-Registrierung per OAuth; die Anmeldung erfolgt deshalb mit Benutzername und Passwort direkt beim Server (das Passwort wird nicht gespeichert, nur das zurückgegebene Token).
- **Netzwerk-Eigenheiten**: Lemmy/PieFed-Beiträge brauchen einen Titel und eine Community, Spark-Beiträge mindestens ein Foto oder Video, PeerTube- und Skylight-Beiträge ein Video. Der Editor zeigt fehlende Angaben je Konto an.
- Nicht unterstützt: Anmeldung bei Bluesky per OAuth – sie setzt eine öffentlich erreichbare Client-Beschreibung (`client-metadata.json` unter einer festen https-Adresse) voraus; bis dahin erfolgt die Anmeldung mit App-Passwort.

## Architektur

```
electron/       Desktop-Hauptprozess (Fenster, Menü, Netzwerk, Anmeldung) und Preload-Brücke
src/
  api/          Netzwerk-Adapter mit gemeinsamer Schnittstelle (client.ts)
    atproto.ts    Bluesky / AT Protocol (@atproto/api)
    spark.ts      Spark (so.sprk.* über den Spark-AppView)
    skylight.ts   Skylight (Video-Feeds wie in der Skylight-App, auf Bluesky-Daten)
    mastodon.ts   Mastodon-kompatible API (Mastodon, Pixelfed, Akkoma, GoToSocial …)
    misskey.ts    Misskey-API (MiAuth, Notes, Chats)
    lemmy.ts      Lemmy (/api/v3) und PieFed (/api/alpha)
    peertube.ts   PeerTube-REST-API (Videos, Kommentare, Upload)
    registry.ts   wählt den passenden Adapter je Konto
    rss.ts        RSS/Atom/JSON-Feed-Parser, Autodiscovery, OPML
    merge.ts      chronologisches Zusammenführen mehrerer paginierter Feeds
    types.ts      gemeinsames Datenmodell (UPost, UProfile, UNotification …)
  components/   Beitragskarten, Medien/Player, Editor, Lightbox, Layout
  pages/        Startseite, Feeds, Threads, Profile, Mitteilungen, Suche, Chats, RSS …
  state/        Zustand (zustand, persistiert) für Konten, Mixe, RSS, Einstellungen
  icons/        FeedSpace-Iconset
build/          Programm-Icon für die Installer
scripts/        Icon-Export, Entwicklungsstart
e2e/            Rauchtest der Desktop-App
.github/        Automatischer Bau der Installer für Windows, macOS und Linux
```

## Lizenz

GNU General Public License v3.0 oder neuer – siehe [LICENSE](LICENSE).
