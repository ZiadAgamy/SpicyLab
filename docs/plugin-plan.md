# SpicyLab plugin plan (external plugins + built-ins)

Status: plan only, nothing implemented.

## 1. Which format first

**CLAP first, VST3 second (and only after a licence decision), LV2 not at all for now.**

- **CLAP** — MIT licensed. A closed-source host can link and ship it with no fee and
  no agreement, which matters because this repo is private and the app is not open
  source. The ABI is C, flat, and designed for hosts: sample-accurate parameter
  events, per-plugin state streams, a separate "plugin provides its own GUI" flag,
  and no COM. It runs on Linux, Windows and macOS from one binary per platform.
- **VST3** — the format most commercial plugins actually ship. The SDK is dual
  licensed: GPLv3 (would force SpicyLab itself open source, which contradicts the
  private repo) or Steinberg's proprietary licence (free but an actual signed
  agreement, with terms on redistribution). That is a business decision, not a
  technical one, so VST3 comes after CLAP works and after Ziad decides on the
  licence.
- **LV2** — ISC, no licensing problem, and the natural format on Linux. But almost
  no Windows/macOS plugins ship it, and hosting it is the most work of the three
  (URIDs, atom sequences). Not worth being the primary.

If we only ever support one: CLAP. It is the format a new host should be built on.

## 2. How to host it

- **Out of process, one child process per plugin instance.** The child loads the
  shared library and does the DSP; the app talks to it over shared memory (audio
  blocks) and a lock-free ring (events, parameters, state). A plugin that segfaults
  or hangs takes down its own process, not the DAW: the host notices the child is
  gone, silences that chain, marks the plugin dead in the UI and offers "reload".
  This is the same shape Bitwig and Reaper use, and it is the only way a random
  third-party binary is allowed near a project.
- **The audio thread never blocks on IPC.** If a plugin misses its deadline the
  host outputs the dry signal (or silence) for that block and counts an xrun. The
  transport and the other tracks keep running.
- **Parameters and automation.** The host owns the parameter model: id, name, range,
  default, current value, and an automation lane in the arrangement. Automation is
  stored in beats and converted to sample offsets at render time, then sent to the
  child as sample-accurate events. Values the plugin changes itself are recorded
  back the same way.
- **State save/restore.** The plugin's own state stream (CLAP `state`, VST3
  `getState`) is stored as an opaque blob in the project file, together with plugin
  id, version, path and a checksum. A project opened on a machine without that
  plugin keeps the blob, shows a "missing plugin" placeholder in the chain and
  never drops the data.
- **GUI.** V1 does not embed the plugin's own editor. Every plugin gets a
  host-drawn parameter panel (sliders generated from its parameter list), which is
  enough to use an effect. A "Open editor" button opens the plugin's own window as
  a separate native window, which is safe precisely because the plugin lives in
  another process. Embedding a native X11/HWND view inside a WebKitGTK/WebView2
  window works on some platforms and breaks on others; it is a later optimisation,
  not a first step.

## 3. Licensing, plainly

- CLAP: MIT. Fine for a closed-source app, fine for a private repo. Keep the licence
  notice.
- VST3 SDK: GPLv3 or Steinberg's agreement. Shipping a closed-source host means
  signing Steinberg's licence. Until Ziad decides that, no VST3 code goes in.
- LV2: ISC, no issue.
- Never commit plugin binaries or SDK copies to the repo. Scan the user's installed
  plugins; do not redistribute them.

## 4. The Linux reality on his machine

His FL Studio plugins are Windows `.dll` builds. They will not load natively on
Linux, period — the desktop runs Linux, and a Windows VST3 is a PE binary that needs
Windows APIs.

- What will load: Linux-native builds — u-he, Surge XT, Vital, TAL, Odin, Cardinal,
  LSP, Calf, and anything CLAP-native (Surge XT, Vital, Bitwig's own).
- Wine bridging (yabridge and friends) genuinely works for a lot of Windows plugins,
  but it means wine plus a bridge per user, extra latency, its own crash modes, and
  a debugging surface we do not control. Not worth building into v1: he already has
  FL Studio for those plugins. If he wants it later, it is a "point SpicyLab at
  yabridge's VST3 folder" feature, not a Wine integration.

## 5. Effort, in phases

- **P0 — smallest honest version.** CLAP effects only, out-of-process, no plugin
  GUI, generic parameter panel, state saved in the project, missing-plugin handling.
  One effect slot per track. This is the phase that proves the model.
- **P1 — instruments and scanning.** Note events to plugins, plugin scanner
  (`~/.clap`, `/usr/lib/clap`, `~/.vst3`, `/usr/lib/vst3`), browser in the dock,
  crash recovery UI, per-plugin CPU metering.
- **P2 — VST3**, after the licence decision, reusing the same out-of-process host.
- **P3 — hardening**: sandbox the child (seccomp/landlock on Linux), watchdog for
  hung plugins, plugin editor windows.

## 6. Built-in instruments and effects (ours)

Cheap, no licensing, works offline, and it is what makes the app feel finished with
no plugin installed. Keep it small and good:

- **Instrument**: one subtractive poly synth — two oscillators (sine/saw/square/pulse,
  detune), noise, a resonant low-pass with its own envelope, one LFO, ADSR, glide.
  Replaces the current test synth. A simple sampler that plays an imported clip
  chromatically comes second.
- **Effects**: 3-band EQ, compressor, delay (already there, needs sync and feedback
  damping), reverb (Freeverb-style), master limiter. Five, tuned, with a consistent
  look.
- **Order**: EQ → compressor → synth → reverb → limiter. The delay and the current
  synth already exist as the starting point.
