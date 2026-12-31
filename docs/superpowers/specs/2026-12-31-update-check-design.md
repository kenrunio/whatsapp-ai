# Weekly update check

Kenny, 31 December 2026: "make functionality that checks once a week if there is a new installer on git
and if so offer to download and install." He approved the design below the same day ("Build it").

## Why

New versions reach a PC only when someone downloads the installer from GitHub and runs it. The app should
find a newer one itself and install it on one click.

## What it does

- **Check.** Once a week (and at a start, if a week has passed) the app asks GitHub for the latest release
  of `kenrunio/whatsapp-ai` (`api.github.com/repos/kenrunio/whatsapp-ai/releases/latest`). The request
  carries nothing about the user or the PC. A failed check is tried again at the next look (every 6 hours).
- **Offer.** A release whose version is higher than the running one opens Personal Settings at
  **Updates**: "WhatsApp Edith 1.5.18 is available", the release's notes, and **Download and install**,
  **Later** (asked again at the next weekly check) and **Skip this version** (that version isn't offered
  again by the weekly check).
- **Install.** Only on his click. The installer named `WhatsApp-Edith-Setup-<version>.exe` in that release
  is downloaded over HTTPS into the temp folder, and checked against the size and the SHA-256 GitHub lists
  for it. A file that doesn't match is deleted and the page says so. One that matches is run, and the app
  quits; the installer opens the new version when it is done.
- **By hand.** **Check for updates** in the same section (it also offers a skipped version), and a
  checkbox to turn the weekly check off (on by default).
- **Google.** The published installer has no Google client built in; Kenny's own build has. Before an
  update is installed, a built-in client is saved as the PC's own (in the encrypted secrets), so Google
  access carries over.

## Not done

- No silent or automatic install: nothing is downloaded or run without the click.
- No pre-releases or drafts, no downgrade, nothing from anywhere but that repository's releases.
- The installers aren't code-signed; the SHA-256 from GitHub's API is what shows the file is the published
  one.

## Approaches

1. **Our own check against GitHub's releases API** (chosen): about 250 lines, no new dependency, every
   step visible and tested; the download address, name, size and hash are all checked.
2. `electron-updater`: needs `latest.yml` published with every release and a new dependency; it downloads
   in the background by default and is harder to test in the end-to-end run. More than is needed.
3. Only a link to the release page: no download or hash check by the app; the browser's download gets
   SmartScreen's warning each time.

## Where

- `src/main/update.ts`: reading a release (`readRelease`), comparing versions, the weekly rule (`due`), the
  download with its checks, and the state the page shows. Everything outside it (network, files, settings,
  running the installer) is handed in, so it is tested without them (`test/update.test.ts`).
- `src/main/index.ts`: wires it up, the 6-hourly look, the four calls from Personal Settings.
- `src/settings/*`: the Updates section.
- Settings: `update: { auto, checkedAt, skipped }`.
- The end-to-end run (fake model) gets a stand-in release from the fake server and never runs an installer.
