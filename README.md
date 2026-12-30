![SpicyLab](docs/spicylab-banner.png)

# SpicyLab

A desktop music studio: arrange audio and MIDI on a timeline, record takes, edit notes, mix, and export. Native window, no browser tab, no account, no subscription.

![Rust](https://img.shields.io/badge/Rust-audio%20engine-dea584?logo=rust&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-interface-3178c6?logo=typescript&logoColor=white)
![Tauri](https://img.shields.io/badge/Tauri-2-24c8db?logo=tauri&logoColor=white)
![Licence](https://img.shields.io/badge/licence-source--available-d9382f)

## The arrangement

![The arrangement](docs/shot-arr.png)

Tracks on the left, clips on the right, transport on top. Audio and MIDI tracks sit side by side, and everything you do to a clip is a single keystroke away.

## The piano roll

![The piano roll](docs/shot-roll.png)

Notes are drawn, moved, resized and deleted directly on the grid, at a 1/16 to 1/4 snap of its own so it can be finer than the arrangement.

## The mixer

![The mixer](docs/shot-mix.png)

Per-track level and pan, a low-pass and a delay on each channel, an FX rack and VST3 slots, and a master bus with its own effects.

## What it does

**Arrangement**
- Audio and instrument tracks, rename, colour, reorder, mute and solo
- Clips: drag, resize, split at the playhead, duplicate, delete, copy and paste
- Quantize a clip's start to the grid, nudge it with the arrow keys, or a sixteenth at a time with Shift
- Snap to bars, beats or halves, and a magnet to turn it off for free placement

**Transport and recording**
- Play, pause, stop, tempo from 20 to 300 BPM with tap tempo, metronome
- Loop region drawn straight on the ruler; the playhead wraps at the end of it
- Count-in of 1 or 2 bars of click before a take, with the transport parked until the count finishes
- Records from the input device onto the armed track and drops the take in as a clip

**Editing**
- Piano roll with its own grid, note velocity, and quantize for the selected note or the whole clip
- Clip envelopes, gain, stretch, pitch, and per-clip timing

**Sound**
- Built-in instrument with two oscillators, sub, noise, filter and envelope
- FX rack and VST3 plugin slots per channel, master bus effects
- Mixdown and stem export

**Files**
- `.spicy` project files, atomic autosave, a `.bak` copy of the last good save, and a recovery screen when a save did not land
- Import WAV, MP3, M4A, AAC, OGG, Opus, FLAC and AIFF
- Export WAV, MP3, M4A and OGG, whole mix or stems

**Desktop**
- `.spicy` file association and single-instance launching
- Self-update: the app reads `version.json` at start-up and offers a newer build; nothing installs unless you pick Update now. The manifest names each platform, and only the Linux build replaces itself: Windows and macOS open the download page, because replacing the running file on those systems leaves nothing that starts again.

## Status

Version 0.7.10. The arrangement, piano roll, mixer, export and recording are proved end to end; recording was proved with a real input signal on a machine with no sound card, using a virtual capture device.

Third-party plugins are proved too. Odin 2 by TheWaveWarden, a free VST3 with a Linux build, was installed into /usr/lib/vst3, appears in the Library, loads on a track with its 2339 parameters listed, and a keyboard note through it reaches the master output: -12.4 dB at the master measured through the engine's audio callback, and -15.7 dB on the app's own peak meter. The plugin needs a display when it loads; a headless load crashes it. It is part of the project, not of the session: save, close, reopen, and it comes back on its track with the settings it had.

Not proved yet, and said plainly rather than implied: the macOS build (it compiles and packages, but nobody has run it on a Mac), and the OS save dialog in front of an export (the render is proved, the picker is not).

The marker, section and tempo rows hold their place at the top of the timeline: on a project with more tracks than the window is tall the tracks scroll under them instead of carrying them away, and the wheel no longer drags the ruler out of sight with it.

One known issue, small: at the very bottom of a long project the track names and their lanes can sit a few pixels apart, because the two scrolling columns are not quite the same height.

## Run it

Linux (the engine talks to ALSA, so a running PipeWire or PulseAudio server is needed, plus the ALSA headers):

```sh
git clone https://github.com/ZiadAgamy/SpicyLab
cd spicylab
npm install
npm run build
cargo build --release
./target/release/spicylab-app
```

`cargo build --release` builds the Rust engine and the Tauri shell together; the binary lands in `target/release/`.

## Project files

A project is a single `.spicy` file: JSON with the tracks, clips, notes and mixer state, plus the media it references by content hash. The engine keeps the audio in its own cache, so a project reopens with the same sound.

## Licence

Source-available, not open source in the OSI sense. The terms are GPL-3.0 with an added restriction against selling the software; the exact text is in [LICENSE](LICENSE). Read it before you build anything on top of it.

## Credits

Built by **Ziad Agamy**.

Type set in Barlow by Jeremy Tribby (SIL Open Font License). Opus audio coding by the Xiph.Org Foundation (BSD), vendored under `engine/vendor/opus`.
