# Video Controller

A browser extension that gives you speed, seek and volume controls on any web video, including players that hide them. It works in Chrome, Edge and Brave.

<p align="center">
  <img src="docs/screenshot-panel.png" alt="Floating panel with seek, speed, volume and extra controls" width="400">
</p>

- **Any speed from 0.1× to 16×.** Pick a preset or fine-tune it.
- **Your speed sticks.** When a site resets the rate, the extension applies your choice again.
- **Seek without a seek bar.** Drag the panel's progress bar or jump 5 or 10 seconds.
- **Finds embedded videos.** The popup lists every video on the page, even inside iframes.
- **Collects nothing.** It makes no network requests and has no analytics.

It asks for access to every site because a video can be on any of them.

## Install

1. Download `video-controller-vX.Y.Z.zip` from the [latest release](https://github.com/pedrosatin/video-controller/releases/latest) and extract it to a folder you will keep. Deleting the folder breaks the extension.
2. Open `chrome://extensions`, `edge://extensions` or `brave://extensions`.
3. Turn on **Developer mode**.
4. Click **Load unpacked** and select the folder.

<details>
<summary>Install or build from source</summary>

Clone the repository and point **Load unpacked** at it:

```bash
git clone https://github.com/pedrosatin/video-controller.git
```

To build the minified bundle, run `bash scripts/build.sh`. It writes `dist/` and the zip.

</details>

## Use

Hover over a video and click the button that appears in its top-left corner. If it does not appear, click the toolbar icon and choose **Control** next to the video.

<p align="center">
  <img src="docs/screenshot-indicator.png" alt="Button shown in the corner of a video on hover" width="420">
  <img src="docs/screenshot-popup.png" alt="Popup listing the videos found on the page" width="300">
</p>

<details>
<summary>Keyboard shortcuts</summary>

Active while the panel is open. Never intercepted while you're typing in inputs or editable fields.

| Key | Action |
|---|---|
| `Space` / `K` | Play / Pause |
| `←` / `→` | Seek −5 s / +5 s |
| `Shift` + `←` / `→` | Seek −10 s / +10 s |
| `↑` / `↓` | Volume up / down |
| `<` / `>` | Speed −0.1× / +0.1× |
| `M` | Mute / unmute |
| `F` | Fullscreen |
| `P` | Picture-in-Picture |
| `L` | Loop |
| `Esc` | Close panel |

</details>

<details>
<summary>Every control in the panel</summary>

| Feature | Details |
|---|---|
| **Seek** | −10 s / −5 s / +5 s / +10 s buttons, or drag the progress bar |
| **Speed control** | Fine-tune ±0.1 / ±0.25, one-click presets 0.25×–4×, full range 0.1×–16× |
| **Speed lock bypass** | If the player forces the rate back, the extension re-asserts your choice |
| **Volume** | Slider + mute toggle |
| **Fullscreen** | Panel stays usable inside fullscreen |
| **Picture-in-Picture** | Float the video above everything |
| **Loop** | Toggle looping on/off |
| **Multiple videos** | Selector appears automatically; iframe videos listed too |
| **On/off switch** | Toggle in the popup; hides the hover indicator and panel everywhere until you turn it back on |
| **Keyboard shortcuts** | Full set, active while the panel is open (see the "Keyboard shortcuts" section) |

- **Drag** the header to move it anywhere (it can't be lost off-screen).
- **Pin** locks the position against accidental drags.
- **✕** or **Esc** closes it.

</details>

<details>
<summary>Troubleshooting</summary>

| Symptom | Fix |
|---|---|
| Popup says "Could not connect" | Refresh the tab: the content script loads on page load |
| Indicator doesn't appear | Video may be smaller than 48 px, or inside a cross-origin iframe the popup can still reach; use the popup instead |
| Speed snaps back | The site fought more than 5 times in one second; set the speed again |

</details>

<details>
<summary>How it gets past restricted players</summary>

Two layers:

1. **Native prototype accessors**: property setters are read straight from `HTMLMediaElement.prototype` and invoked with `.call(video, value)`, sidestepping per-instance `Object.defineProperty` locks.
2. **Rate re-assertion**: some players listen for `ratechange` and force the speed back. The extension remembers the speed *you* chose and re-applies it whenever the site reverts it (with a safety cap so it never enters an infinite loop).

</details>

<details>
<summary>Permissions and privacy</summary>

- **No data is collected, stored, or transmitted.** Everything runs locally in your browser.
- No background service worker, no network requests, no analytics.
- The broad host access (`<all_urls>`) exists only because videos can appear on any site.
- The `storage` permission holds a single local flag (on/off state), never synced or transmitted.

</details>

<details>
<summary>File structure and releases</summary>

```
video-controller/
├── manifest.json       # Chrome Extension Manifest V3
├── content.js          # Video detection, floating panel, frame messaging
├── content.css         # Panel and indicator styles
├── popup.html          # Toolbar popup
├── popup.js            # Popup logic (aggregates videos from all frames)
├── docs/               # Screenshots used in this README
└── icons/              # 16 / 48 / 128 px icons
```

Fully automatic: every push to `main` builds the minified zip and publishes it to a GitHub Release tagged `v<version>` from `manifest.json` (tag created by CI). Pushing again without bumping the version updates the same release's zip; bumping the version creates a new release.

</details>

## Contributing

Found a bug or have an idea for an improvement? Please [open an issue](https://github.com/pedrosatin/video-controller/issues) describing it.

Made by [@pedrosatin](https://github.com/pedrosatin). MIT, see [LICENSE](LICENSE).
