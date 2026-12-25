# SpicyLab

A desktop DAW. This repo holds the app shell and the real audio engine.

```
engine/      Rust audio engine (CPAL): device, transport clock, audio callback
src-tauri/   Tauri 2 desktop window, thin command layer over the engine
src/         React + TypeScript UI (Vite)
engine/alsa/ headless ALSA config used when the machine has no sound card
```

## What is real in this phase

- The audio device is opened for real (CPAL / ALSA) and the callback runs.
- Play / stop start and stop that engine. The playhead is computed from the
  frames the device actually consumed, so it follows audio time.
- Tempo is real: bars/beats derive from the engine clock, and changing tempo
  keeps the playhead where it is.
- The master meter is fed by the peak of every buffer the callback produced.
- The status corner reports the real device name, sample rate and period.

Everything else in the window is visibly disabled on purpose: track headers,
save, record, dock tabs. Nothing pretends to work.

There is a `test tone` toggle in the status bar. It is a diagnostic, not a
feature: with an empty arrangement the master meter has no signal to show, so
the engine can render a 440 Hz tone at -18 dBFS while the transport runs.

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

## Engine CLI (phase 1 tool, still here)

```sh
./target/release/spicylab-engine --list
./target/release/spicylab-engine --headless --device spicylab_null --freq 440 --seconds 2 --wav tone.wav
```
