# SpicyLab

A desktop DAW. This repo holds the app shell and the real audio engine.

```
engine/      Rust audio engine (CPAL): device, transport clock, audio callback
src-tauri/   Tauri 2 desktop window, thin command layer over the engine
src/         React + TypeScript UI (Vite)
engine/alsa/ headless ALSA config used when the machine has no sound card
```

## What is real in this phase (0.2.0)

- The audio device is opened for real (CPAL / ALSA) and the callback runs.
- Play / stop start and stop that engine. The playhead is computed from the
  frames the device actually consumed, so it follows audio time.
- Tempo is real: bars/beats derive from the engine clock, and changing tempo
  keeps the playhead where it is.
- The master meter is fed by the peak of every buffer the callback produced.
- The status corner reports the real device name, sample rate and period.

- Tracks: audio and instrument types, rename, colour, mute, solo, delete,
  reorder.
- Import (button or drag a file onto the window): decoded with Symphonia, copied
  into the project at `~/.spicylab/media`, drawn as real peaks inside the clip.
- Clips: select, move, trim either edge, split at the playhead, duplicate,
  delete, snap to bar/beat/off.
- Timeline: bar ruler, beat grid, horizontal and vertical scroll, zoom.
- Tempo changes keep the playhead in beats and re-flow clips (an 8 s clip is
  16 beats at 120 BPM and 12 beats at 90 BPM).

Everything else in the window is visibly disabled on purpose: save button,
record arm, dock tabs. Nothing pretends to work.

Instrument (MIDI) tracks exist as track types but cannot hold clips yet: MIDI
clips and the instrument engine come next.

There is a `test tone` toggle in the status bar. It is a diagnostic, not a
feature: with an empty arrangement the master meter has no signal to show, so
the engine can render a 440 Hz tone at -18 dBFS while the transport runs.

## Licence

SpicyLab is free to use and modify. If you distribute it, or a version you
changed, it has to go out under the same licence. Selling it, or charging for
it in any form, is not allowed.

The full terms are in [LICENSE](LICENSE): the GNU GPL version 3 plus a no-sale
restriction, called the SpicyLab Source-Available Licence 1.0. It is based on
GPL-3.0 but it is not the GPL.

## Requirements

- Rust stable
- Node 18+ and npm
- Tauri 2 Linux deps: `libwebkit2gtk-4.1-dev libgtk-3-dev libayatana-appindicator3-dev librsvg2-dev libxdo-dev libssl-dev`
- ALSA headers: `libasound2-dev pkg-config`

## Build and run

```sh
npm install
npm run build              # tsc + vite -> dist/
cargo build --release      # engine + desktop app
./target/release/spicylab-app
```

## No sound card

If `/dev/snd` does not exist the engine writes the bundled
`engine/alsa/headless-null.conf` to a temp path, points `ALSA_CONFIG_PATH` at
it, opens the `spicylab_null` PCM and paces the callback with a software clock
so the transport still runs at real time. The status bar says
`ALSA · headless null sink` and the engine reports `paced by software clock`.

Set `SPICYLAB_ALSA_CONF` to use a different ALSA config.

## Project files

`~/.spicylab/project.json` holds the project; media copies live in
`~/.spicylab/media`. Every edit saves automatically.

## Headless demo

```sh
./target/release/spicylab-app --import /path/to/file.wav
```

imports a file at startup (creates an audio track if needed), so a demo does
not depend on the file dialog.

## Engine CLI (phase 1 tool, still here)

```sh
./target/release/spicylab-engine --list
./target/release/spicylab-engine --headless --device spicylab_null --freq 440 --seconds 2 --wav tone.wav
```
