# SpicyLab

A free desktop DAW (digital audio workstation) — an open-source music
production app in Rust, for Linux, Windows and macOS.

**Status: phase 1 — the audio engine is real.** There is no UI yet. What exists
is a small Rust binary, `spicylab-engine`, that opens a real output device
through [CPAL](https://github.com/RustAudio/cpal), renders a sine tone on the
device's audio callback, and then proves what came out: it captures every sample
the callback produced into a WAV file and reports the numbers it measured
(callbacks, frames, peak, RMS, measured frequency). Every number it prints comes
from samples the callback actually produced. Nothing is simulated.

## What works today

- List the output devices CPAL sees, and which one is the default.
- Open a device by name (or the default) and play a sine tone for a set time.
- Capture the rendered samples to a mono 16-bit WAV and report what they contain.
- Run without a sound card, using the bundled headless ALSA config with software
  null and file sinks.

## Requirements

- Rust stable (`rustup`, or your distro's `cargo`)
- ALSA headers and `pkg-config` on Linux: `libasound2-dev` / `alsa-lib-devel`

## Build

```sh
cargo build --release
```

The binary lands at `target/release/spicylab-engine`.

## Run

List devices:

```sh
./target/release/spicylab-engine --list
```

Render a two-second 440 Hz tone on the default device:

```sh
./target/release/spicylab-engine --device default --freq 440 --seconds 2 --amp 0.25 --wav tone.wav
```

### Headless (no sound card)

On a machine without `/dev/snd`, ALSA has no hardware device to open. The repo
ships `alsa/headless-null.conf`, which adds two software PCM devices:
`spicylab_null` (ALSA null sink) and `spicylab_file` (ALSA file sink, which
writes the exact samples the device received to `/tmp/spicylab-sink.raw`).
`--headless` points ALSA at that config:

```sh
./target/release/spicylab-engine --headless --list
./target/release/spicylab-engine --headless --device spicylab_null --freq 440 --seconds 2 --amp 0.25 --wav tone.wav
```

## CLI flags

| flag | meaning |
| --- | --- |
| `--list` | print host, output devices and the default device, then exit |
| `--headless` | use `alsa/headless-null.conf` (software sinks, no sound card needed) |
| `--device NAME` | open this device (exact name, else case-insensitive substring) |
| `--freq HZ` | sine frequency, default 440 |
| `--seconds S` | render length, default 2 |
| `--amp 0..1` | sine amplitude, default 0.25 |
| `--wav PATH` | where to write the rendered mono 16-bit WAV, default `spicylab-test-tone.wav` |
| `-h`, `--help` | usage |

## Reading the report

```
device             : spicylab_null
sample_rate        : 44100 Hz
channels           : 2
buffer_size        : Default
callbacks          : 46139
frames_seen        : 203472990
frames_captured    : 88200
duration           : 2.0000 s (wall 2.3003 s)
peak               : 0.250000
rms                : 0.176776
measured_freq      : 440.00 Hz (target 440.00)
```

`frames_seen` is every frame handed to the device; `frames_captured` is the
first `--seconds` worth, which is what lands in the WAV. On the null and file
sinks the device has no clock, so the callback runs free and `frames_seen` runs
far ahead of realtime; the engine prints a note when it notices. On real
hardware the driver paces the callback.

## Layout

```
src/main.rs              the engine: device listing, sine render, WAV capture, report
alsa/headless-null.conf  software PCM devices for machines with no sound card
app-icon.png             the app icon (1024x1024 source for platform icon sets)
```

## Roadmap

A stub, still to be agreed:

- [x] **Phase 1** — real audio output: device enumeration, callback render, measured proof
- [ ] **Phase 2** — app shell: Tauri window, transport, device and sample-rate settings
- [ ] **Phase 3** — tracks and timeline: clips, sample playback, recording
- [ ] **Phase 4** — mixer and effects: gain, pan, insert effects
- [ ] **Phase 5** — export: mixdown to WAV, project save/load

## License

MIT — see [LICENSE](LICENSE).
