# Eagle GIF Saver for X

[日本語](README.ja.md) | English

A Chrome/Edge Manifest V3 extension that saves GIFs to [Eagle](https://eagle.cool/) with **Alt + right-click**, while staying compatible with Eagle's official browser extension.

On X.com/Twitter, animated GIFs are not delivered as original GIF files. X stores them as MP4 loops under `video.twimg.com/tweet_video/...mp4`. This extension can capture those loops, convert them back into real GIF files in the page, and send the result to Eagle's local API.

## Features

- **Alt + right-click to save**: keep Eagle's official extension enabled and use this extension only when you need GIF handling.
- **X.com GIF support**: converts MP4-only X/Twitter GIF loops into real GIF files in-page.
- **Normal video detection**: regular X.com videos are not saved as GIFs.
- **Source URL preservation**: the tweet URL is stored as the Eagle item website/source.
- **Direct GIF URL support**: plain `.gif`, Giphy, and Tenor URLs are saved directly when available.

## Requirements

- [Eagle](https://eagle.cool/) installed and running.
- Eagle's local API available at `http://localhost:41595`.
- Chrome, Edge, or another Chromium-based browser.

## Install From GitHub Releases

1. Open the [Releases](../../releases) page.
2. Download `eagle-gif-saver-for-x-vX.Y.Z.zip`.
3. Unzip it.
4. Open `chrome://extensions` or `edge://extensions`.
5. Enable **Developer mode**.
6. Click **Load unpacked** and select the unzipped folder that contains `manifest.json`.

After updating the extension, reload open X.com tabs.

## Install From Source

```bash
git clone https://github.com/<you>/eagle-gif-alt-saver.git
cd eagle-gif-alt-saver
```

Then load this folder as an unpacked extension from `chrome://extensions`.

## Usage

- Hold **Alt** and **right-click** on a GIF to save it to Eagle.
- On X.com, play the GIF once so the page has a `<video>` element, then Alt + right-click it.
- Normal X.com videos are ignored automatically.

## Options

Open the extension popup to configure:

| Option | Default | Description |
| --- | --- | --- |
| Tags | `gif` | Comma-separated tags applied to saved items. |
| Eagle folder ID | empty | Leave blank to save to the library root. |
| Only save URLs that look like GIFs | on | Avoids saving MP4 previews by accident. |
| Convert X.com (Twitter) MP4 loops to GIF | on | Enables in-page MP4-to-GIF conversion. |
| Require Alt + right-click | on | Keeps Eagle's normal menu available when Alt is not held. |
| Block right-click menu on X.com | off | Hides the native/Eagle menu on X.com during saves. |
| Enable saving on non-X.com sites | off | Enables the generic GIF saver outside X.com/Twitter. |

## Packaging

Run this before creating a release:

```powershell
./scripts/package-extension.ps1
```

The ZIP is written to `dist/`.

To publish a GitHub Release, update `manifest.json`, commit, push a matching tag, then create the release with the ZIP:

```powershell
git tag v0.9.6
git push origin main
git push origin v0.9.6
gh release create v0.9.6 dist/eagle-gif-saver-for-x-v0.9.6.zip --title "Eagle GIF Saver for X v0.9.6" --notes-file dist/release-notes.md
```

The package script can verify that the tag matches `manifest.json` version:

```powershell
$env:GITHUB_REF_NAME = "v0.9.6"
./scripts/package-extension.ps1 -VerifyTag
Remove-Item Env:GITHUB_REF_NAME
```

## Project Layout

| File | Role |
| --- | --- |
| `src/x-com-detect.js` | Detects X.com media, classifies GIFs vs. normal videos, resolves tweet URLs, and finds MP4 loop sources. |
| `src/vendor/gifencoder.js` | Bundled synchronous GIF encoder. |
| `src/x-page-save.js` | Captures frames from page video/MP4, encodes GIF bytes, and sends the result to Eagle. |
| `src/content.js` | Alt + right-click handling, toasts, and routing. |
| `src/background.js` | Service worker for context menus and Eagle API calls. |
| `src/popup.*` | Settings UI. |
| `scripts/*.ps1` | Validation and release ZIP packaging. |

## License

MIT. The bundled GIF encoder (`src/vendor/gifencoder.js`) is derived from the public-domain jsgif / Kevin Weiner AnimatedGifEncoder lineage.
