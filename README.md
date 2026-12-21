# GIF Studio – Android app

The GIF Studio web app packaged as a native Android app with [Capacitor](https://capacitorjs.com/).
Everything runs on the phone: no server, no uploads, works offline (Tailwind CSS and the GIF encoder are bundled).

- Package id: `com.gifstudio.app` (change it in `capacitor.config.json` **before** your first build if you plan to publish)
- Supports Android 7.0+ (API 24) up to Android 16 (API 36)
- Saving: tapping **Download GIF** opens the Android share sheet (Save to Files, Photos/Drive, WhatsApp, …)

## Settings & themes

- A **gear button** sits at the far right of the Home and Editor headers and opens the **Settings** popup.
- **Themes**: *Default* (soft pastel) or *Retro* (cream paper, thick outlines, hard shadows, monospace type). The choice is applied
  instantly and remembered on the device (`localStorage` key `gifstudio.theme`). To add another theme, add it to `THEMES` in
  `www/js/app.js` and write a `html[data-theme="<id>"]` block in `www/css/styles.css`.

## Cover tool (blur / pixelate / hide an area)

Editor bottom bar -> **Cover**. Draw a box on the picture (drag to draw, drag the dots to resize, drag inside to move), choose
**Blur**, **Pixelate**, **Black** or **White**, set the **Strength**, then tap the tick. The same area is covered on every frame
inside the trim range. The box has a fixed position, so for a moving subject cover it in sections (trim, cover, trim again).
Undo (editor header) reverses it. Note: once applied the pixels are gone from the project, so keep a saved copy if you may need the original.

## Projects, autosave & GIF editing

- **Projects** (header): save the whole editable state locally – every frame in order, canvas size, rotation,
  speed/timing, filter, text overlay and export settings. Open, rename, delete, or *Save as new copy*.
  **Save** overwrites the open project; the status line under the title shows saved / unsaved / last autosave.
- **Autosave & recovery**: ~1.5 s after each edit (and when the app goes to the background) a draft is written.
  If the app was closed or killed with unsaved work, the next launch offers to **Restore** or **Discard** it.
  Saving a project clears the draft. **Reset** discards the draft; saved projects are never touched by it.
- **Import animated GIFs** (tap the upload area, or mix GIFs with PNG/JPG/WebP): each GIF frame becomes its own
  timeline frame, fully composited (disposal methods handled) with transparency and its own delay.
  The first GIF into an empty timeline also adopts its size, speed, loop count and transparency.
  Duplicate / delete / reorder frames with the timeline buttons, edit, and export as usual.
- **Keep each frame's original timing** (Canvas & timing panel, appears when frames carry delays): the speed slider
  then scales the original per-frame delays instead of forcing one uniform delay.
- **Trim workspace** (between the preview and the timeline): play/time pill, Set Start / Set End, Start/End steppers (±0.1 s),
  a filmstrip with draggable `‹ ›` handles and a scrubbable playhead. Non-destructive: trimmed-out frames are dimmed in the
  timeline, skipped in preview and export, and the range is saved with the project. Reset trim restores everything.
- **Direction** (editor tab, next to Speed): tap Normal ➜, Reverse ⬅ or Ping-Pong ⇄. The preview plays while you choose, and the
  choice applies to GIF, video and image export. (Loop, in Playback, is separate: it only sets how many times the GIF repeats.)
- **Text layers** (up to 10): each has its own text, size, colours, position and an optional *time range* (same clock as
  the Trim panel). Drag a text directly on the preview to move it. Old single-text projects open as one layer.
- **Export as video or images**: MP4 (or WebM if the WebView can't do MP4), recorded in real time from the same renderer; the
  current frame as PNG/JPG; or all frames in the trim range as a ZIP. Size, rotation, filter, text, trim and direction apply.
  On Android the result opens the share sheet (Save to Files, Photos, WhatsApp, …).
- **Transparent background** (Canvas & timing panel): exports real GIF transparency.

Storage: IndexedDB inside the app's WebView (no extra permissions or plugins; works in a browser too). Projects live in
the app's private storage and are removed if you uninstall the app or clear its data. Duplicated frames share one stored image.
GIFs are capped at 300 frames and a memory budget (very large GIFs are scaled down, you are told when).

- **Text style sheet** (dock **Text** button, **Style…** in the Text panel, or tap a text on the preview): a bottom sheet with the text
  field plus five tabs – *Recent* styles, *Text colour* (letter and line spacing, swatches, opacity, hue/shade picker), *Outline*
  (width + colour), *Background* (padding + colour, or none) and *Font* (size, family, bold). Changes show live on the preview;
  ✓ keeps them (and remembers the style under Recent), ✕ puts the text back as it was. Everything is saved with the project.
- **Compress** (tool dock under the preview, or *Compress…* in the Export panel): a dialog with **Resolution** (ruler slider, scales the
  output size at the current aspect ratio), **Quality** (1–100, default 70; below 70 it also limits colours per channel, which shrinks the
  file) and **Repeat** (∞, 1, 5, 10, 15, 20). **OK** applies the values to the output settings (they are saved with the project) and
  renders the compressed GIF right away so you see the new file size; **Cancel** changes nothing.

## Option A – Get an APK with no Android tooling (GitHub Actions)

1. Create a new GitHub repository and push this folder to it (`git init`, `git add .`, `git commit`, `git push`).
2. Open the repo's **Actions** tab → **Build Android APK** → **Run workflow** (it also runs on every push to `main`).
3. When it finishes (~5 min), download the **gif-studio-debug-apk** artifact, unzip it, and copy `app-debug.apk` to your phone.
4. Open it on the phone and allow "Install unknown apps" when asked.

## Option B – Build on your own computer

Requirements: Node 22+, JDK 21, and the Android SDK (easiest: install Android Studio).

```bash
npm install
npm run sync            # compiles Tailwind and copies www/ into android/
cd android
./gradlew assembleDebug # Windows: gradlew.bat assembleDebug
```

The APK is written to `android/app/build/outputs/apk/debug/app-debug.apk`.
To run it on a connected phone/emulator instead: `npm run open` (opens Android Studio) and press ▶.

## Editing the app

The web code lives in `www/` (`index.html`, `css/`, `js/`). After changing it run `npm run sync` again.
If you add new Tailwind classes, `npm run build:css` (part of `sync`) regenerates `www/css/tailwind.css`.

## Publishing to Google Play

A debug APK is only for your own testing. For the Play Store you need a signed **release** bundle
(`./gradlew bundleRelease` + a keystore). See https://capacitorjs.com/docs/android/deploying-to-google-play

## Notes

- Long videos use a lot of RAM on phones. Keep clips to a few seconds and use a modest extraction FPS.
- Chrome-based WebView is required (default on every supported Android version).
