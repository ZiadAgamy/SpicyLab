import { useCallback, useEffect, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import * as api from "./lib/api";
import type { EngineStatus, TransportState } from "./lib/api";
import type {
  AutoParam,
  Clip,
  MediaAsset,
  Note,
  Project,
  SnapMode,
  Track,
  TrackKind,
} from "./lib/types";
import {
  DEFAULT_TIME_SIG,
  METERS,
  TRACK_COLORS,
  beatsPerBar,
  clipLengthBeats,
  isMidiClip,
  newId,
  projectEndBeat,
  snapBeat,
} from "./lib/types";
import { History } from "./lib/history";
import UpdateNotice from "./components/UpdateNotice";
import { SKIPPED_KEY, checkForUpdate, releasePage, type UpdateOffer } from "./lib/update";
import TopBar from "./components/TopBar";
import TrackHeaders from "./components/TrackHeaders";
import Arrangement from "./components/Arrangement";
import Toolbar from "./components/Toolbar";
import About from "./components/About";
import Shortcuts from "./components/Shortcuts";
import Settings from "./components/Settings";
import FxRack from "./components/FxRack";
import PluginPanel from "./components/PluginPanel";
import SetupWizard from "./components/SetupWizard";
import NewProject from "./components/NewProject";
import { TEMPLATES } from "./lib/templates";
import ColorPalette from "./components/ColorPalette";
import type { ApplyTarget } from "./components/ClipEditor";
import Export from "./components/Export";
import type { MenuGroup } from "./components/AppMenu";
import { MenuStrip } from "./components/MenuBar";
import Options, { type OptionsCategory } from "./components/Options";
import QuitConfirm from "./components/QuitConfirm";
import Details from "./components/Details";
import OpenFailed from "./components/OpenFailed";
import type { MenuBarPosition, MenuBarStyle } from "./components/MenuBar";
import type { SpicyDevice, SpicyEffect } from "./lib/devices";
import { newFxSlot } from "./lib/fx";
import ContextMenu from "./components/ContextMenu";
import type { MenuItem } from "./components/ContextMenu";
import Mixer from "./components/Mixer";
import type { DockTab } from "./components/Mixer";
import Splash from "./components/Splash";
import StatusBar from "./components/StatusBar";

function makeTrack(kind: TrackKind, index: number): Track {
  return {
    id: newId("track"),
    name:
      kind === "bus"
        ? `Bus ${index + 1}`
        : kind === "audio"
          ? `Audio ${index + 1}`
          : `Instrument ${index + 1}`,
    kind,
    bus: kind === "bus",
    output: null,
    sends: [],
    color: TRACK_COLORS[index % TRACK_COLORS.length],
    muted: false,
    solo: false,
    height: 96,
    gain: 1,
    pan: 0,
    filter: { enabled: false, cutoff_hz: 12000, resonance: 0.7 },
    delay: { enabled: false, time_ms: 250, feedback: 0.3, mix: 0.25 },
    synth: {
      wave: "sine",
      attack_ms: 8,
      decay_ms: 140,
      sustain: 0.65,
      release_ms: 240,
      gain: 0.7,
      octave: 0,
      detune_cents: 0,
      sub: 0,
      noise: 0,
      cutoff_hz: 0,
      cutoff_env: 0,
    },
    fx: [],
    automation: [],
    show_automation: false,
  };
}

/** What the last run left the bottom panel in: which tab, and whether it was shut. */
function readDockState(): { open: boolean; tab: DockTab } {
  try {
    const raw = localStorage.getItem("spicylab.dock");
    if (raw) {
      const saved = JSON.parse(raw) as { open?: unknown; tab?: unknown };
      const tab =
        saved.tab === "mixer" || saved.tab === "keys" || saved.tab === "piano" || saved.tab === "browser"
          ? (saved.tab as DockTab)
          : "mixer";
      // A panel he shut stays shut; anything else opens it.
      return { open: saved.open !== false, tab };
    }
  } catch {
    // unreadable or missing: fall through to the default
  }
  return { open: true, tab: "mixer" };
}

export default function App() {
  const [status, setStatus] = useState<EngineStatus | null>(null);
  const [project, setProject] = useState<Project | null>(null);
  const [openFailure, setOpenFailure] = useState<api.OpenFailure | null>(null);
  const [transport, setTransport] = useState<TransportState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [tapping, setTapping] = useState(false);
  const updateTrackRef = useRef<
    ((id: string, patch: Partial<Track>) => void) | null
  >(null);
  const onRecordRef = useRef<(() => void) | null>(null);
  const [aboutOpen, setAboutOpen] = useState(false);
  /** The one-line hint for whatever control the pointer is resting on. */
  const [hint, setHint] = useState<string | null>(null);
  /** The new-project dialog: empty project or a template. */
  const [newOpen, setNewOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [fxTarget, setFxTarget] = useState<string | null>(null);
  /** The channel whose VST3 plugin panel is open: a track id, "master", or null. */
  const [vstTarget, setVstTarget] = useState<string | null>(null);
  /** The first-run setup, also reachable from Options. */
  // First run on this machine: the wizard opens by itself once, then never
  // again once Finish has recorded it. The flag is localStorage, so it is per
  // machine and per user profile, not per project.
  const [colorPick, setColorPick] = useState<{ id: string; x: number; y: number } | null>(null);
  const [setupOpen, setSetupOpen] = useState(() => {
    try {
      return localStorage.getItem("spicylab.setup") !== "done";
    } catch {
      return false;
    }
  });
  const [exportOpen, setExportOpen] = useState(false);
  const [detailsOpen, setDetailsOpen] = useState(false);
  // Which of the three menu-bar shapes is in use. Remembered per machine, like
  // the setup flag, so it comes back the way he left it.
  const [menuStyle, setMenuStyle] = useState<MenuBarStyle>(() => {
    try {
      const saved = localStorage.getItem("spicylab.menubar.v2");
      if (saved === "bar" || saved === "sheet" || saved === "strip") return saved;
      // A fresh install opens with the command strip: the shape he picked.
      return "strip";
    } catch {
      return "strip";
    }
  });
  // Where the command strip sits: top of the window, under the transport, or
  // at the foot of the arrangement over the mixer.
  const [menuPosition, setMenuPosition] = useState<MenuBarPosition>(() => {
    try {
      const saved = localStorage.getItem("spicylab.menubar.pos");
      if (saved === "top" || saved === "strip" || saved === "bottom") return saved;
      return "strip";
    } catch {
      return "strip";
    }
  });
  const [meterDb, setMeterDb] = useState(-60);
  // The loop region: alt-drag on the ruler draws it, the transport button runs it.
  const [loopOn, setLoopOn] = useState(false);
  const [loopRange, setLoopRange] = useState({ start: 0, end: 16 });
  const toggleLoop = useCallback(() => {
    setLoopOn((wasOn) => {
      const next = !wasOn;
      void api.setLoop(next, loopRange.start, loopRange.end).catch(() => undefined);
      return next;
    });
  }, [loopRange]);
  const setLoopRegion = useCallback((start: number, end: number) => {
    setLoopRange({ start, end });
    setLoopOn(true);
    void api.setLoop(true, start, end).catch(() => undefined);
  }, []);
  // Selection is a list. The last clip picked is the primary one the editors
  // and the piano roll follow; every clip in the list moves, quantizes and
  // deletes together.
  const [selectedClips, setSelectedClips] = useState<string[]>([]);
  const selectedClip = selectedClips.length ? selectedClips[selectedClips.length - 1] : null;
  const setSelectedClip = useCallback((id: string | null) => {
    setSelectedClips(id === null ? [] : [id]);
  }, []);
  /** Shift-click adds a clip to the selection, or takes it out again. */
  const selectClip = useCallback((id: string | null, additive: boolean) => {
    if (id === null) {
      setSelectedClips([]);
      return;
    }
    setSelectedClips((prev) => {
      if (!additive) return [id];
      return prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id];
    });
  }, []);
  /** Select every clip in the arrangement, for Edit > Select all and Ctrl+A. */
  const selectAllClips = useCallback(() => {
    setSelectedClips((project?.clips ?? []).map((clip) => clip.id));
  }, [project]);
  // Bumped when the setup wizard closes, so the browser re-reads which devices
  // and plugins the library step left ticked.
  const [libraryVersion, setLibraryVersion] = useState(0);
  /** The sample the clip editor is working on, when one was clicked. */
  const [browserPick, setBrowserPick] = useState<api.SampleEntry | null>(null);
  // The bottom panel slides away and comes back on the tab it was left on, and
  // both of those survive a restart the way the menu-bar shape does.
  const dockSaved = readDockState();
  const [dockTab, setDockTab] = useState<DockTab>(dockSaved.tab);
  const [dockOpen, setDockOpen] = useState(dockSaved.open);
  useEffect(() => {
    try {
      localStorage.setItem("spicylab.dock", JSON.stringify({ open: dockOpen, tab: dockTab }));
    } catch {
      // a webview without storage keeps the choice for this session only
    }
  }, [dockOpen, dockTab]);
  const openDock = (tab: DockTab) => {
    setDockTab(tab);
    setDockOpen(true);
  };
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null);
  const [selectedTrack, setSelectedTrack] = useState<string | null>(null);
  // Notes held down on the computer keyboard, so the on-screen keys light up
  // while they sound.
  const [heldNotes, setHeldNotes] = useState<number[]>([]);
  const [pxPerBeat, setPxPerBeat] = useState(16);
  // The Options popup. It previews on the live window while it is open, so a
  // snapshot of what was in use is kept to put back on Cancel; Apply keeps it.
  const [optionsOpen, setOptionsOpen] = useState(false);
  const [optionsCategory, setOptionsCategory] = useState<OptionsCategory>("menubar");
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const optionsSnapshot = useRef<{ style: MenuBarStyle; position: MenuBarPosition; zoom: number } | null>(null);
  const openOptions = useCallback(
    (category: OptionsCategory) => {
      optionsSnapshot.current = { style: menuStyle, position: menuPosition, zoom: pxPerBeat };
      setOptionsCategory(category);
      setOptionsOpen(true);
    },
    [menuStyle, menuPosition, pxPerBeat],
  );
  const applyOptions = useCallback(() => {
    try {
      localStorage.setItem("spicylab.menubar.v2", menuStyle);
      localStorage.setItem("spicylab.menubar.pos", menuPosition);
    } catch {
      // a webview without storage keeps the choice for this session only
    }
    optionsSnapshot.current = null;
    setOptionsOpen(false);
  }, [menuStyle, menuPosition]);
  const cancelOptions = useCallback(() => {
    const snap = optionsSnapshot.current;
    if (snap) {
      setMenuStyle(snap.style);
      setMenuPosition(snap.position);
      setPxPerBeat(snap.zoom);
    }
    optionsSnapshot.current = null;
    setOptionsOpen(false);
  }, []);
  const [snap, setSnap] = useState<SnapMode>("bar");
  // the grid the magnet goes back to when it is switched on again
  const [grid, setGrid] = useState<SnapMode>("bar");
  const [busy, setBusy] = useState(false);
  const [saveState, setSaveState] = useState("not saved yet");
  // The header already tracks whether what is on screen is written out; the close
  // guard reads that too, so a change made by a path that skips applyProject still asks.
  const saveStateRef = useRef(saveState);
  saveStateRef.current = saveState;
  const isDirty = () => dirtyRef.current || !saveStateRef.current.startsWith("saved");
  const [meters, setMeters] = useState<Record<string, number>>({});
  const [masterDb, setMasterDb] = useState(-60);
  const [metronome, setMetronome] = useState(false);
  const [armed, setArmed] = useState<string | null>(null);
  const [recording, setRecording] = useState(false);
  // A published newer build, offered once at start-up. Nothing is downloaded
  // or changed until he picks Update now.
  const [updateOffer, setUpdateOffer] = useState<UpdateOffer | null>(null);
  // Bars of click before capture starts: 0, 1 or 2. Remembered between runs.
  const [countIn, setCountIn] = useState(() => {
    const stored = window.localStorage.getItem("spicylab.countin");
    const bars = stored === null ? 1 : Number(stored);
    return Number.isFinite(bars) && bars >= 0 && bars <= 2 ? bars : 1;
  });
  const countingIn = transport?.counting_in ?? 0;
  const [input, setInput] = useState<api.InputInfo | null>(null);
  const history = useRef(new History<Project>());
  const clipboard = useRef<Clip | null>(null);
  const [historyDepth, setHistoryDepth] = useState({ undo: 0, redo: 0 });

  const noticeTimer = useRef<number | null>(null);
  const projectRef = useRef<Project | null>(null);
  const transportRef = useRef<TransportState | null>(null);
  const meterRef = useRef(-60);

  // The bottom line doubles as a hint bar: whatever control the pointer is on
  // says what it does there, in the same plain words as its tooltip. The
  // tooltip itself is taken off the element while it is hovered, so the
  // browser's own bubble does not sit on top of the app.
  useEffect(() => {
    const find = (node: EventTarget | null): HTMLElement | null => {
      // The pointer often lands on the icon inside a button, and an SVG icon is
      // not an HTMLElement, so start from any element and walk up.
      let el = node instanceof Element ? (node as HTMLElement) : null;
      while (el && el !== document.body) {
        if (el.dataset.tip) return el;
        const title = el.getAttribute("title");
        if (title && title.trim()) return el;
        el = el.parentElement;
      }
      return null;
    };
    const onOver = (event: MouseEvent) => {
      const el = find(event.target);
      if (!el) {
        setHint(null);
        return;
      }
      const title = el.getAttribute("title");
      if (title) {
        el.dataset.tip = title;
        el.removeAttribute("title");
      }
      const text = (el.dataset.tip ?? "").trim();
      setHint(text || null);
    };
    const onOut = (event: MouseEvent) => {
      const el = find(event.target);
      if (el && el.dataset.tip && !el.getAttribute("title")) {
        el.setAttribute("title", el.dataset.tip);
      }
      setHint(null);
    };
    document.addEventListener("mouseover", onOver, true);
    document.addEventListener("mouseout", onOut, true);
    return () => {
      document.removeEventListener("mouseover", onOver, true);
      document.removeEventListener("mouseout", onOut, true);
    };
  }, []);

  /** True while the project on screen differs from what is on disk. */
  const dirtyRef = useRef(false);
  const closingRef = useRef(false);
  const [quitAsk, setQuitAsk] = useState(false);

  const applyProject = useCallback((next: Project) => {
    projectRef.current = next;
    dirtyRef.current = true;
    setProject(next);
  }, []);

  const flashNotice = useCallback((text: string | null) => {
    setNotice(text);
    if (noticeTimer.current !== null) window.clearTimeout(noticeTimer.current);
    noticeTimer.current = text ? window.setTimeout(() => setNotice(null), 12000) : null;
  }, []);

  const saveNow = useCallback(() => {
    const current = projectRef.current;
    if (!current) return;
    setSaveState("saving...");
    api
      .projectSave(current)
      .then(() => {
        dirtyRef.current = false;
        const now = new Date();
        setSaveState(
          `saved ${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`
        );
      })
      .catch((e) => setSaveState(`not saved: ${String(e)}`));
  }, []);

  /** Leave the app for good: close() runs again, this time with the guard open. */
  const finishQuit = useCallback(() => {
    closingRef.current = true;
    void getCurrentWindow().close();
  }, []);

  const quitSave = useCallback(async () => {
    const current = projectRef.current;
    if (current) {
      try {
        await api.projectSave(current);
        dirtyRef.current = false;
      } catch (e) {
        // It did not save, so do not quit and lose it: say so and stay.
        setError(String(e));
        setQuitAsk(false);
        return;
      }
    }
    finishQuit();
  }, [finishQuit]);

  /** True when closing now would throw away work the project file does not have. */
  /** (kept next to the close handlers so both quit routes use one rule.) */

  // Closing the window, or Ctrl+Q, asks first when there is unsaved work.
  useEffect(() => {
    let unlisten: (() => void) | undefined;
    let gone = false;
    void getCurrentWindow()
      .onCloseRequested((event) => {
        if (closingRef.current || !isDirty()) return;
        event.preventDefault();
        setQuitAsk(true);
      })
      .then((fn) => {
        if (gone) fn();
        else unlisten = fn;
      })
      .catch(() => undefined);
    const onKey = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== "q") return;
      event.preventDefault();
      if (!isDirty()) {
        finishQuit();
        return;
      }
      setQuitAsk(true);
    };
    window.addEventListener("keydown", onKey);
    return () => {
      gone = true;
      window.removeEventListener("keydown", onKey);
      unlisten?.();
    };
  }, [finishQuit]);

  /** A project that would not open is reported once the window is up. */
  useEffect(() => {
    let tries = 0;
    let timer = 0;
    const ask = () => {
      api
        .projectOpenFailure()
        .then((failure) => {
          if (failure) setOpenFailure(failure);
          else if (++tries < 4) timer = window.setTimeout(ask, 1200);
        })
        .catch(() => undefined);
    };
    timer = window.setTimeout(ask, 800);
    return () => window.clearTimeout(timer);
  }, []);

  /** Write the project out and hand it to the engine. */
  const persist = useCallback((next: Project) => {
    setSaveState("saving…");
    api
      .projectSave(next)
      .then(() => {
        dirtyRef.current = false;
        const now = new Date();
        setSaveState(
          `saved ${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`
        );
      })
      .catch((e) => {
        setSaveState("not saved");
        setError(String(e));
      });
  }, []);

  const syncHistory = useCallback(() => {
    setHistoryDepth(history.current.depth);
  }, []);

  /** Adopt a project the engine handed back (open, import, recover, freeze):
   * the ref follows it, so the next edit saves into the right file, and a
   * fresh document starts clean. */
  const adoptProject = useCallback(
    (next: Project, dirty: boolean) => {
      applyProject(next);
      dirtyRef.current = dirty;
      // The snapshots in the history are of the project that was open before,
      // so they cannot be undone into this one.
      history.current.clear();
      syncHistory();
    },
    [applyProject, syncHistory]
  );

  const mutate = useCallback(
    (fn: (project: Project) => Project, coalesce = false) => {
      const current = projectRef.current;
      if (!current) return;
      const next = fn(current);
      // One history entry per gesture: a slider drag keeps folding into the
      // entry it started until the pointer rests.
      history.current.push(current, coalesce);
      syncHistory();
      applyProject(next);
      persist(next);
    },
    [applyProject, persist, syncHistory]
  );

  useEffect(() => {
    let alive = true;
    Promise.all([api.engineStatus(), api.projectLoad()])
      .then(([engine, loaded]) => {
        if (!alive) return;
        setStatus(engine);
        applyProject(loaded);
        // Opening the project is not a change to it: nothing to ask about yet.
        dirtyRef.current = false;
        if (loaded.media.length > 0 || loaded.tracks.length > 0) setSaveState("saved");
        setError(null);
      })
      .catch((e) => alive && setError(String(e)));
    return () => {
      alive = false;
    };
  }, [applyProject]);

  useEffect(() => {
    let alive = true;
    const tick = async () => {
      try {
        const next = await api.transportState();
        if (!alive) return;
        setTransport(next);
        const level = next.peak > 0 ? next.peak_db : -60;
        const value = Math.max(level, meterRef.current - 1.2, -60);
        meterRef.current = value;
        setMeterDb(value);
      } catch (e) {
        if (alive) setError(String(e));
      }
    };
    tick();
    const timer = window.setInterval(tick, 33);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, []);

  useEffect(() => {
    let alive = true;
    const tick = async () => {
      try {
        const state = await api.mixerState();
        if (!alive) return;
        const next: Record<string, number> = {};
        for (const track of state.tracks) next[track.id] = track.peak_db;
        setMeters(next);
        setMasterDb(state.master_peak_db);
      } catch {
        /* engine not ready yet */
      }
    };
    const timer = window.setInterval(tick, 60);
    tick();
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, []);

  const updateTrack = useCallback(
    (id: string, patch: Partial<Track>) => {
      mutate(
        (p) => ({
          ...p,
          tracks: p.tracks.map((track) => (track.id === id ? { ...track, ...patch } : track)),
        }),
        true
      );
    },
    [mutate]
  );

  /** Change a clip that is already on the timeline. */
  const updateClip = useCallback(
    (clipId: string, patch: Partial<Clip>, coalesce = false) => {
      mutate(
        (p) => ({
          ...p,
          clips: p.clips.map((clip) => (clip.id === clipId ? { ...clip, ...patch } : clip)),
        }),
        coalesce,
      );
    },
    [mutate],
  );

  /**
   * The clip editor's rendered audio becomes the clip on the track: a new clip
   * at the playhead, or the audio of the clip being edited. The file in the
   * sample pack is never touched, and the new file is a normal project asset,
   * so the edit saves and reopens with the song.
   */
  const applyEdit = useCallback(
    (asset: MediaAsset, target: ApplyTarget) => {
      mutate((prev) => {
        const env = target.env;
        const pitch = target.pitch;
        const pitch_mode = target.pitchMode;
        if (target.replaceClipId) {
          return {
            ...prev,
            media: [...prev.media, asset],
            clips: prev.clips.map((clip) =>
              clip.id === target.replaceClipId
                ? {
                    ...clip,
                    media_id: asset.id,
                    name: asset.name.replace(/\.(wav|mp3|m4a|aac|ogg|oga|opus|flac|aif|aiff)$/i, ""),
                    source_offset_sec: 0,
                    duration_sec: asset.duration_sec,
                    env,
                    pitch,
                    pitch_mode,
                  }
                : clip,
            ),
          };
        }
        const wanted = prev.tracks.find((t) => t.id === selectedTrack && t.kind === "audio");
        const existing = wanted ?? prev.tracks.find((t) => t.kind === "audio");
        const track = existing ?? makeTrack("audio", prev.tracks.length);
        const tracks = existing ? prev.tracks : [...prev.tracks, track];
        setSelectedTrack(track.id);
        const clip: Clip = {
          id: newId("clip"),
          track_id: track.id,
          media_id: asset.id,
          name: asset.name.replace(/\.(wav|mp3|m4a|aac|ogg|oga|opus|flac|aif|aiff)$/i, ""),
          start_beat: snapBeat(transport?.beats ?? 0, snap, project?.time_sig),
          source_offset_sec: 0,
          duration_sec: asset.duration_sec,
          gain: 1,
          env,
          pitch,
          pitch_mode,
        };
        setSelectedClip(clip.id);
        return {
          ...prev,
          tracks,
          media: [...prev.media, asset],
          clips: [...prev.clips, clip],
        };
      });
    },
    [mutate, selectedTrack, snap, transport?.beats],
  );

  /** Open a track's automation lane on one parameter. */
  const showLane = useCallback(
    (trackId: string, param: AutoParam) => {
      updateTrack(trackId, { show_automation: true, auto_param: param });
    },
    [updateTrack],
  );

  const setMasterGain = useCallback(
    (gain: number) => {
      mutate((p) => ({ ...p, master_gain: gain }), true);
      void api.setMasterGain(gain).catch(() => undefined);
    },
    [mutate]
  );

  // Capture device for the record control: null means this machine has none.
  // The device can take a moment to appear while the engine starts, so a
  // missing one is asked for again before the record button stays dark.
  useEffect(() => {
    let alive = true;
    let tries = 0;
    const read = () => {
      void api
        .inputInfo()
        .then((info) => {
          if (!alive) return;
          setInput(info);
          if (!info && tries < 6) {
            tries += 1;
            window.setTimeout(read, 1500);
          }
        })
        .catch(() => alive && setInput(null));
    };
    read();
    return () => {
      alive = false;
    };
  }, []);

  /** Stop capturing, bring the take in as a clip and stop the transport. */
  const finishRecording = useCallback(async () => {
    try {
      const take = await api.recordStop();
      setRecording(false);
      setTransport(await api.stop());
      setBusy(true);
      const asset = await api.importAudio(take.path);
      mutate((prev) => {
        const track =
          prev.tracks.find((t) => t.id === take.track_id) ??
          prev.tracks.find((t) => t.kind === "audio");
        if (!track) return prev;
        const clipName = take.name.replace(/\.(wav|mp3|m4a|aac|ogg|oga|opus|flac|aif|aiff)$/i, "");
        // Recording over a part that is already there keeps both: the new pass
        // becomes another take of the same clip instead of a clip on top of it.
        const existing = prev.clips.find(
          (item) =>
            item.track_id === track.id &&
            item.kind !== "midi" &&
            Math.abs(item.start_beat - take.start_beat) < 1
        );
        if (existing) {
          const takes = [...(existing.takes ?? []), { media_id: asset.id, name: clipName }];
          return {
            ...prev,
            media: [...prev.media, asset],
            clips: prev.clips.map((item) =>
              item.id === existing.id
                ? { ...item, takes, active_take: takes.length - 1 }
                : item
            ),
          };
        }
        const clip: Clip = {
          id: newId("clip"),
          track_id: track.id,
          media_id: asset.id,
          name: clipName,
          start_beat: take.start_beat,
          source_offset_sec: 0,
          duration_sec: asset.duration_sec,
          gain: 1,
          takes: [{ media_id: asset.id, name: clipName }],
          active_take: 0,
        };
        const tracks = prev.tracks.some((t) => t.id === track.id)
          ? prev.tracks
          : [...prev.tracks, track];
        return {
          ...prev,
          tracks,
          media: [...prev.media, asset],
          clips: [...prev.clips, clip],
        };
      });
      setNotice(
        take.peak < 1e-5
          ? `Recorded ${asset.duration_sec.toFixed(1)} s, but the take is silent: the capture device sent no audio. Check the microphone the session is using.`
          : `Recorded ${asset.duration_sec.toFixed(1)} s of audio`
      );
      setError(null);
    } catch (e) {
      setError(String(e));
      setRecording(false);
    } finally {
      setBusy(false);
    }
  }, [mutate]);

  const onRecord = useCallback(async () => {
    if (countingIn > 0) {
      await api.cancelCountIn().catch(() => undefined);
      setRecording(false);
      flashNotice("Count-in cancelled, nothing was recorded");
      return;
    }
    if (recording) {
      await finishRecording();
      return;
    }
    // Ask again at the moment of recording: the engine may have found the
    // capture device since the button was drawn.
    let device = input;
    if (!device) {
      // Reopening the default capture device is what the engine does when the
      // one it opened at start-up never came up, so ask for it by hand here.
      device = await api.setInputDevice(null).catch(() => null);
      if (!device) device = await api.inputInfo().catch(() => null);
      if (device) setInput(device);
    }
    if (!device) {
      setError("Recording needs a microphone: this machine has no capture device.");
      return;
    }
    const current = projectRef.current;
    if (!current) return;
    // Record onto the armed track. With nothing armed the button is not a dead
    // end: it arms the selected audio track, or the first one, and adds an
    // audio track when the project has none. Either way it says what it did.
    let target = armed ? current.tracks.find((t) => t.id === armed) ?? null : null;
    let added = false;
    if (!target) {
      target =
        current.tracks.find((t) => t.id === selectedTrack && t.kind === "audio") ??
        current.tracks.find((t) => t.kind === "audio") ??
        null;
    }
    if (!target) {
      target = makeTrack("audio", current.tracks.length);
      added = true;
      const fresh = target;
      mutate((prev) => ({ ...prev, tracks: [...prev.tracks, fresh] }));
    }
    const onto = target;
    setArmed(onto.id);
    try {
      await api.recordStart(onto.id, countIn);
      setRecording(true);
      setError(null);
      flashNotice(
        countIn > 0
          ? `${countIn} bar${countIn > 1 ? "s" : ""} of count-in, then recording onto ${onto.name}${added ? ", a new audio track" : ""}: press record again to cancel the count-in`
          : `Recording onto ${onto.name}${added ? ", a new audio track" : ""}: press record again or stop to finish the take`
      );
    } catch (e) {
      setError(String(e));
    }
  }, [recording, countingIn, countIn, armed, finishRecording, input, selectedTrack, mutate, flashNotice]);

  const noteOn = useCallback((trackId: string, note: number) => {
    void api.noteOn(trackId, note).catch(() => undefined);
  }, []);

  const noteOff = useCallback((trackId: string, note: number) => {
    void api.noteOff(trackId, note).catch(() => undefined);
  }, []);

  // The computer keyboard plays the selected instrument while the instrument
  // dock is open: the QWERTY row is one octave from C, and a held key keeps
  // its note on until it comes back up.
  useEffect(() => {
    if (dockTab !== "keys") return;
    const KEYS: Record<string, number> = {
      a: 0, w: 1, s: 2, e: 3, d: 4, f: 5, t: 6, g: 7, y: 8, h: 9, u: 10, j: 11, k: 12,
    };
    const track = project?.tracks.find(
      (item) => item.id === selectedTrack && item.kind === "instrument"
    );
    if (!track) return;
    const base = 48 + (track.synth?.octave ?? 0) * 12;
    const noteFor = (key: string) => {
      const offset = KEYS[key.toLowerCase()];
      return offset === undefined ? null : Math.min(127, Math.max(0, base + offset));
    };
    const down = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable)
      ) {
        return;
      }
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      const note = noteFor(event.key);
      if (note === null || event.repeat) return;
      event.preventDefault();
      setHeldNotes((prev) => (prev.includes(note) ? prev : [...prev, note]));
      noteOn(track.id, note);
    };
    const up = (event: KeyboardEvent) => {
      const note = noteFor(event.key);
      if (note === null) return;
      setHeldNotes((prev) => prev.filter((item) => item !== note));
      noteOff(track.id, note);
    };
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
    };
  }, [dockTab, project?.tracks, selectedTrack, noteOn, noteOff]);

  // Notes from a hardware MIDI keyboard play the selected instrument, with the
  // velocity they were struck at. Released notes always let go, even after the
  // device disappears.
  useEffect(() => {
    const off = listen<{ note: number; velocity: number; on: boolean }>("midi-note", (event) => {
      const track = project?.tracks.find(
        (item) => item.id === selectedTrack && item.kind === "instrument"
      );
      if (!track) return;
      const { note, velocity, on } = event.payload;
      if (on) {
        setHeldNotes((prev) => (prev.includes(note) ? prev : [...prev, note]));
        void api.noteOnVel(track.id, note, velocity).catch(() => undefined);
      } else {
        setHeldNotes((prev) => prev.filter((item) => item !== note));
        noteOff(track.id, note);
      }
    });
    return () => {
      void off.then((fn) => fn());
    };
  }, [project?.tracks, selectedTrack, noteOff]);

  const runExport = useCallback(
    async (format: string, bitDepth: number, bitrateKbps: number, stems: boolean) => {
      try {
        const path = await api.pickExportPath(format);
        if (!path) return;
        setBusy(true);
        const message = stems
          ? await api.exportStems(path, format, bitDepth, bitrateKbps)
          : await api.exportAudio(path, format, bitDepth, bitrateKbps);
        flashNotice(`Exported ${message}`);
        setExportOpen(false);
        setError(null);
      } catch (e) {
        // Close the panel and say why in the status line: an export that never
        // happened should never look like one that did.
        setExportOpen(false);
        const reason = String(e);
        setError(reason);
        flashNotice(reason);
      } finally {
        setBusy(false);
      }
    },
    [flashNotice]
  );

  const undo = useCallback(() => {
    const current = projectRef.current;
    if (!current) return;
    const previous = history.current.undo(current);
    if (!previous) return;
    applyProject(previous);
    persist(previous);
    syncHistory();
  }, [applyProject, persist, syncHistory]);

  const redo = useCallback(() => {
    const current = projectRef.current;
    if (!current) return;
    const next = history.current.redo(current);
    if (!next) return;
    applyProject(next);
    persist(next);
    syncHistory();
  }, [applyProject, persist, syncHistory]);

  const onPlay = useCallback(async () => {
    try {
      setTransport(transport?.playing ? await api.pause() : await api.play());
      setError(null);
    } catch (e) {
      setError(String(e));
    }
  }, [transport?.playing]);

  const toggleMetronome = useCallback(async () => {
    const next = !metronome;
    try {
      setTransport(await api.setMetronome(next));
      setMetronome(next);
    } catch (e) {
      setError(String(e));
    }
  }, [metronome]);

  const onPrev = useCallback(async () => {
    try {
      setTransport(await api.seek(0));
    } catch (e) {
      setError(String(e));
    }
  }, []);

  const onNext = useCallback(async () => {
    if (!project) return;
    try {
      setTransport(await api.seek(projectEndBeat(project)));
    } catch (e) {
      setError(String(e));
    }
  }, [project]);

  const onStop = useCallback(async () => {
    try {
      if (recording) {
        await finishRecording();
        return;
      }
      setTransport(await api.stop());
    } catch (e) {
      setError(String(e));
    }
  }, [recording, finishRecording]);

  /** The project meter: the control steps through the common ones. */
  const onMeter = useCallback(() => {
    mutate((p) => {
      const cur = p.time_sig ?? DEFAULT_TIME_SIG;
      const at = METERS.findIndex((m) => m[0] === cur[0] && m[1] === cur[1]);
      return { ...p, time_sig: METERS[(at + 1) % METERS.length] };
    });
  }, [mutate]);

  // The playhead follows the engine, and the tempo field has to read it from
  // inside a callback, so it is kept in a ref as well as in state.
  useEffect(() => {
    transportRef.current = transport;
  }, [transport]);

  const onTempo = useCallback(
    async (bpm: number) => {
      try {
        setTransport(await api.setTempo(bpm));
        // Typing a tempo edits the change the playhead is inside, when there is
        // one; before the first change it sets the tempo the project starts at.
        const beat = transportRef.current?.beats ?? 0;
        mutate((p) => {
          const changes = p.tempo_changes ?? [];
          let index = -1;
          changes.forEach((change, at) => {
            if (change.beat <= beat + 0.001) index = at;
          });
          if (index < 0) return { ...p, tempo: bpm };
          const next = changes.slice();
          next[index] = { ...next[index], bpm };
          return { ...p, tempo_changes: next };
        });
      } catch (e) {
        setError(String(e));
      }
    },
    [mutate]
  );

  // Tap tempo. Each press adds an interval; the tempo is the average of the
  // last few, the engine follows on every tap so the metronome locks while he
  // taps, and the whole burst lands in the history as one entry when it stops.
  const tapRef = useRef<{
    times: number[];
    base: Project | null;
    timer: number | null;
  }>({ times: [], base: null, timer: null });

  const endTapBurst = useCallback(() => {
    const tap = tapRef.current;
    if (tap.timer !== null) {
      window.clearTimeout(tap.timer);
      tap.timer = null;
    }
    const finalProject = projectRef.current;
    if (
      tap.base &&
      finalProject &&
      tap.times.length >= 2 &&
      tap.base.tempo !== finalProject.tempo
    ) {
      history.current.push(tap.base, false);
      syncHistory();
      persist(finalProject);
    }
    tap.times = [];
    tap.base = null;
    setTapping(false);
  }, [persist, syncHistory]);

  updateTrackRef.current = updateTrack;
  onRecordRef.current = onRecord;

  const onTapTempo = useCallback(() => {
    const now = performance.now();
    const tap = tapRef.current;
    const last = tap.times[tap.times.length - 1];
    if (tap.times.length === 0 || last === undefined || now - last > 2000) {
      tap.times = [];
      tap.base = projectRef.current;
    }
    tap.times.push(now);
    if (tap.times.length > 6) tap.times.shift();
    setTapping(true);
    if (tap.times.length >= 2) {
      const times = tap.times;
      const intervals: number[] = [];
      for (let i = 1; i < times.length; i += 1) intervals.push(times[i] - times[i - 1]);
      const average = intervals.reduce((sum, value) => sum + value, 0) / intervals.length;
      const bpm = Math.min(300, Math.max(20, Math.round((60000 / average) * 10) / 10));
      void api.setTempo(bpm).then(setTransport).catch(() => undefined);
      const current = projectRef.current;
      if (current) applyProject({ ...current, tempo: bpm });
    }
    if (tap.timer !== null) window.clearTimeout(tap.timer);
    tap.timer = window.setTimeout(() => endTapBurst(), 2000);
  }, [applyProject, endTapBurst]);

  const onToggleTestTone = useCallback(async () => {
    try {
      setTransport(await api.setTestTone(!(transport?.test_tone ?? false)));
    } catch (e) {
      setError(String(e));
    }
  }, [transport?.test_tone]);

  const onSeek = useCallback(async (beats: number) => {
    try {
      setTransport(await api.seek(beats));
    } catch (e) {
      setError(String(e));
    }
  }, []);

  const addTrack = useCallback(
    (kind: TrackKind) => {
      mutate((p) => {
        const track = makeTrack(kind, p.tracks.length);
        setSelectedTrack(track.id);
        return { ...p, tracks: [...p.tracks, track] };
      });
    },
    [mutate]
  );

  /** Freeze a channel, or put its clips back. The engine hands the project back. */
  /** Bring a MIDI file in: its parts become instrument channels. */
  const importMidi = useCallback(async () => {
    try {
      const next = await api.midiImport();
      adoptProject(next, false);
    } catch (e) {
      const text = String(e);
      if (!text.includes("no MIDI file picked")) setError(text);
    }
  }, [adoptProject]);

  /** Write the project's notes out as a MIDI file. */
  const exportMidi = useCallback(async () => {
    try {
      await api.midiExport();
    } catch (e) {
      const text = String(e);
      if (!text.includes("no place picked")) setError(text);
    }
  }, []);

  const freezeTrack = useCallback(
    (id: string) => {
      void api
        .trackFreeze(id)
        .then((next) => {
          // Freezing is an edit: it can be undone like any other.
          const current = projectRef.current;
          if (current) {
            history.current.push(current, false);
            syncHistory();
          }
          applyProject(next);
          persist(next);
        })
        .catch(() => undefined);
    },
    [applyProject, persist, syncHistory]
  );

  /** Send a channel into a bus, or back to the master with null. */
  const routeTrack = useCallback(
    (id: string, output: string | null) => {
      mutate((p) => ({
        ...p,
        tracks: p.tracks.map((track) => (track.id === id ? { ...track, output } : track)),
      }));
    },
    [mutate]
  );

  /** Add or remove a send from a channel into a bus. */
  const toggleSend = useCallback(
    (id: string, to: string) => {
      mutate((p) => ({
        ...p,
        tracks: p.tracks.map((track) => {
          if (track.id !== id) return track;
          const sends = track.sends ?? [];
          const has = sends.some((send) => send.to === to);
          return {
            ...track,
            sends: has
              ? sends.filter((send) => send.to !== to)
              : [...sends, { to, level: 0.5 }],
          };
        }),
      }));
    },
    [mutate]
  );

  const renameTrack = useCallback(
    (id: string, name: string) => {
      mutate((p) => ({
        ...p,
        tracks: p.tracks.map((track) => (track.id === id ? { ...track, name } : track)),
      }));
    },
    [mutate]
  );

  /** Open the colour palette for a track at the point it was asked for. */
  const openColor = useCallback((id: string, x: number, y: number) => {
    setColorPick({ id, x, y });
  }, []);

  const cycleColor = useCallback(
    (id: string) => {
      mutate((p) => ({
        ...p,
        tracks: p.tracks.map((track) => {
          if (track.id !== id) return track;
          const index = TRACK_COLORS.indexOf(track.color);
          return { ...track, color: TRACK_COLORS[(index + 1) % TRACK_COLORS.length] };
        }),
      }));
    },
    [mutate]
  );

  const toggleMute = useCallback(
    (id: string) => {
      mutate((p) => ({
        ...p,
        tracks: p.tracks.map((t) => (t.id === id ? { ...t, muted: !t.muted } : t)),
      }));
    },
    [mutate]
  );

  const toggleSolo = useCallback(
    (id: string) => {
      mutate((p) => ({
        ...p,
        tracks: p.tracks.map((t) => (t.id === id ? { ...t, solo: !t.solo } : t)),
      }));
    },
    [mutate]
  );

  const deleteTrack = useCallback(
    (id: string) => {
      mutate((p) => ({
        ...p,
        tracks: p.tracks.filter((t) => t.id !== id),
        clips: p.clips.filter((c) => c.track_id !== id),
      }));
      setSelectedTrack((current) => (current === id ? null : current));
    },
    [mutate]
  );

  const moveTrack = useCallback(
    (id: string, direction: -1 | 1) => {
      mutate((p) => {
        const index = p.tracks.findIndex((t) => t.id === id);
        const target = index + direction;
        if (index < 0 || target < 0 || target >= p.tracks.length) return p;
        const tracks = [...p.tracks];
        const [moved] = tracks.splice(index, 1);
        tracks.splice(target, 0, moved);
        return { ...p, tracks };
      });
    },
    [mutate]
  );

  const reorderTracks = useCallback(
    (from: number, to: number) => {
      mutate((p) => {
        if (from === to || from < 0 || from >= p.tracks.length) return p;
        const tracks = [...p.tracks];
        const [moved] = tracks.splice(from, 1);
        tracks.splice(Math.max(0, Math.min(tracks.length, to)), 0, moved);
        return { ...p, tracks };
      });
    },
    [mutate]
  );

  /** Drag a clip: when it is part of a multi-selection the whole selection
   *  travels with it, keeping the spacing between the clips. */
  const moveClip = useCallback(
    (id: string, startBeat: number) => {
      mutate((p) => {
        const moving = p.clips.find((c) => c.id === id);
        if (!moving) return p;
        const group =
          selectedClips.length > 1 && selectedClips.includes(id) ? selectedClips : [id];
        const ids = new Set(group);
        let delta = startBeat - moving.start_beat;
        const lowest = Math.min(
          ...p.clips.filter((c) => ids.has(c.id)).map((c) => c.start_beat)
        );
        if (lowest + delta < 0) delta = -lowest;
        return {
          ...p,
          clips: p.clips.map((c) =>
            ids.has(c.id) ? { ...c, start_beat: c.start_beat + delta } : c
          ),
        };
      });
    },
    [mutate, selectedClips]
  );

  const trimClip = useCallback(
    (id: string, trim: { startBeat: number; offsetSec: number; durationSec: number }) => {
      mutate((p) => ({
        ...p,
        clips: p.clips.map((c) =>
          c.id === id
            ? {
                ...c,
                start_beat: trim.startBeat,
                source_offset_sec: Math.max(0, trim.offsetSec),
                duration_sec: Math.max(0.05, trim.durationSec),
                ...(isMidiClip(c)
                  ? { length_beats: (Math.max(0.05, trim.durationSec) * p.tempo) / 60 }
                  : {}),
              }
            : c
        ),
      }));
    },
    [mutate]
  );

  const deleteClip = useCallback(() => {
    if (selectedClips.length === 0) return;
    const doomed = new Set(selectedClips);
    mutate((p) => ({ ...p, clips: p.clips.filter((c) => !doomed.has(c.id)) }));
    setSelectedClips([]);
  }, [mutate, selectedClips]);

  /** Pull the selected clip's start onto the grid. A MIDI clip keeps its
   *  length; its notes are quantized in the piano roll. */
  const quantizeClip = useCallback(() => {
    if (selectedClips.length === 0) return;
    const chosen = new Set(selectedClips);
    const mode: SnapMode = snap === "off" ? grid : snap;
    let moved = 0;
    mutate((p) => ({
      ...p,
      clips: p.clips.map((c) => {
        if (!chosen.has(c.id)) return c;
        const at = snapBeat(c.start_beat, mode);
        if (at === c.start_beat) return c;
        moved += 1;
        return { ...c, start_beat: at };
      }),
    }));
    flashNotice(
      moved === 0
        ? `The ${chosen.size > 1 ? "clips" : "clip"} already sit on the ${mode} grid`
        : `Quantized ${moved} ${moved > 1 ? "clips" : "clip"} to the ${mode} grid`
    );
  }, [mutate, selectedClips, snap, grid, flashNotice]);

  const duplicateClip = useCallback(() => {
    const p = projectRef.current;
    if (!p || selectedClips.length === 0) return;
    const chosen = selectedClips
      .map((id) => p.clips.find((c) => c.id === id))
      .filter((clip): clip is Clip => Boolean(clip));
    if (chosen.length === 0) return;
    const copies: Clip[] = chosen.map((clip) => ({
      ...clip,
      id: newId("clip"),
      start_beat: clip.start_beat + clipLengthBeats(clip, p.tempo),
    }));
    mutate((prev) => ({ ...prev, clips: [...prev.clips, ...copies] }));
    setSelectedClips(copies.map((copy) => copy.id));
  }, [mutate, selectedClips]);

  /** Arrow keys move the selected clip one grid step; with Shift held the step
   *  is a sixteenth, for fine placing. */
  const nudgeClip = useCallback(
    (direction: -1 | 1, fine: boolean) => {
      if (selectedClips.length === 0) return;
      const chosen = new Set(selectedClips);
      const step = fine
        ? 0.25
        : snap === "bar"
          ? beatsPerBar(project?.time_sig)
          : snap === "half"
            ? 0.5
            : 1;
      mutate((prev) => ({
        ...prev,
        clips: prev.clips.map((c) =>
          chosen.has(c.id)
            ? { ...c, start_beat: Math.max(0, c.start_beat + direction * step) }
            : c
        ),
      }));
    },
    [mutate, selectedClips, snap, project?.time_sig]
  );

  const copyClip = useCallback(() => {
    const p = projectRef.current;
    if (!p || !selectedClip) return;
    const clip = p.clips.find((c) => c.id === selectedClip);
    if (!clip) return;
    clipboard.current = clip;
    flashNotice("Clip copied");
  }, [selectedClip, flashNotice]);

  const pasteClip = useCallback(() => {
    const p = projectRef.current;
    const clip = clipboard.current;
    if (!p || !clip) return;
    const copy: Clip = {
      ...clip,
      id: newId("clip"),
      start_beat: snapBeat(transport?.beats ?? 0, snap, project?.time_sig),
    };
    mutate((prev) => ({ ...prev, clips: [...prev.clips, copy] }));
    setSelectedClip(copy.id);
  }, [mutate, snap, transport?.beats]);

  /** Double-clicking an instrument lane writes a new one-bar MIDI clip there. */
  const createMidiClip = useCallback(
    (trackId: string, atBeat: number) => {
      const p = projectRef.current;
      if (!p) return;
      const track = p.tracks.find((item) => item.id === trackId);
      if (!track || track.kind !== "instrument") return;
      // One bar, in whatever meter the project is in.
      const lengthBeats = beatsPerBar(p.time_sig);
      const clip: Clip = {
        id: newId("clip"),
        track_id: trackId,
        media_id: "",
        name: "MIDI",
        start_beat: Math.max(0, snapBeat(atBeat, snap, project?.time_sig)),
        source_offset_sec: 0,
        duration_sec: (lengthBeats * 60) / p.tempo,
        gain: 1,
        kind: "midi",
        length_beats: lengthBeats,
        notes: [],
      };
      mutate((prev) => ({ ...prev, clips: [...prev.clips, clip] }));
      setSelectedTrack(trackId);
      setSelectedClip(clip.id);
      openDock("piano");
      flashNotice("New MIDI clip: click the piano roll grid to write notes");
    },
    [mutate, snap, flashNotice]
  );

  /** Replace the notes of one MIDI clip. */
  const updateNotes = useCallback(
    (clipId: string, notes: Note[]) => {
      mutate((p) => ({
        ...p,
        clips: p.clips.map((clip) => (clip.id === clipId ? { ...clip, notes } : clip)),
      }));
    },
    [mutate]
  );

  // Keyboard: space plays and stops, delete removes the selected clip,
  // Ctrl+C / Ctrl+V copy and paste it, Ctrl+Z / Ctrl+Shift+Z walk the history.
  useEffect(() => {
    const typing = (target: EventTarget | null) => {
      const el = target as HTMLElement | null;
      return !!el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.isContentEditable);
    };
    const onKey = (event: KeyboardEvent) => {
      if (typing(event.target)) return;
      const key = event.key.toLowerCase();
      if (event.ctrlKey || event.metaKey) {
        if (event.altKey) return;
        if (key === "z") {
          event.preventDefault();
          if (event.shiftKey) redo();
          else undo();
        } else if (key === "y") {
          event.preventDefault();
          redo();
        } else if (key === "c") {
          event.preventDefault();
          copyClip();
        } else if (key === "v") {
          event.preventDefault();
          pasteClip();
        } else if (key === "a") {
          event.preventDefault();
          selectAllClips();
        }
        return;
      }
      if (key === " " || event.code === "Space") {
        event.preventDefault();
        if (recording) void finishRecording();
        else if (transport?.playing) void onStop();
        else void onPlay();
      } else if (key === "delete" || key === "backspace") {
        if (!selectedClip) return;
        event.preventDefault();
        deleteClip();
      } else if (key === "arrowleft" || key === "arrowright") {
        if (!selectedClip) return;
        event.preventDefault();
        nudgeClip(key === "arrowleft" ? -1 : 1, event.shiftKey);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [
    undo,
    redo,
    copyClip,
    pasteClip,
    deleteClip,
    nudgeClip,
    onPlay,
    onStop,
    recording,
    finishRecording,
    selectAllClips,
    selectedClip,
    transport?.playing,
  ]);

  const splitAtPlayhead = useCallback(() => {
    const p = projectRef.current;
    const beats = transport?.beats;
    if (!p || !selectedClip || beats === undefined) return;
    const clip = p.clips.find((c) => c.id === selectedClip);
    if (!clip) return;
    const lengthBeats = clipLengthBeats(clip, p.tempo);
    const relative = beats - clip.start_beat;
    if (relative <= 0.05 || relative >= lengthBeats - 0.05) return;
    const secPerBeat = 60 / p.tempo;
    if (isMidiClip(clip)) {
      const notes = clip.notes ?? [];
      const leftNotes: Note[] = [];
      const rightNotes: Note[] = [];
      for (const note of notes) {
        if (note.start < relative) {
          leftNotes.push({
            ...note,
            length: Math.min(note.length, relative - note.start),
          });
        } else {
          rightNotes.push({ ...note, id: newId("note"), start: note.start - relative });
        }
      }
      const leftMidi: Clip = {
        ...clip,
        duration_sec: relative * secPerBeat,
        length_beats: relative,
        notes: leftNotes,
      };
      const rightMidi: Clip = {
        ...clip,
        id: newId("clip"),
        start_beat: clip.start_beat + relative,
        duration_sec: (lengthBeats - relative) * secPerBeat,
        length_beats: lengthBeats - relative,
        notes: rightNotes,
      };
      mutate((prev) => ({
        ...prev,
        clips: prev.clips.flatMap((c) => (c.id === clip.id ? [leftMidi, rightMidi] : [c])),
      }));
      setSelectedClip(rightMidi.id);
      return;
    }
    const left: Clip = { ...clip, duration_sec: relative * secPerBeat };
    const right: Clip = {
      ...clip,
      id: newId("clip"),
      start_beat: clip.start_beat + relative,
      source_offset_sec: clip.source_offset_sec + relative * secPerBeat,
      duration_sec: clip.duration_sec - relative * secPerBeat,
    };
    mutate((prev) => ({
      ...prev,
      clips: prev.clips.flatMap((c) => (c.id === clip.id ? [left, right] : [c])),
    }));
    setSelectedClip(right.id);
  }, [mutate, selectedClip, transport?.beats]);

  /** Right-click a clip: the things you do to a clip, on the clip you pointed at. */
  /** Change how long a clip plays, or how it gets there. */
  const setClipStretch = useCallback(
    (clipId: string, patch: Partial<Clip>) => {
      mutate((p) => ({
        ...p,
        clips: p.clips.map((clip) => (clip.id === clipId ? { ...clip, ...patch } : clip)),
      }));
    },
    [mutate]
  );

  /** Write a copy of the song with its samples packed inside one file. */
  const savePackedCopy = useCallback(async () => {
    const current = projectRef.current;
    if (!current) return;
    try {
      const path = await api.pickProjectFile();
      if (!path) return;
      await api.projectSavePacked(path, current);
      setNotice(`Saved a single-file copy to ${path}`);
    } catch (reason) {
      setError(String(reason));
    }
  }, []);

  /** Open a project from disk, packed or not. */
  const openProjectFile = useCallback(async () => {
    try {
      const path = await api.pickOpenProject();
      if (!path) return;
      const opened = await api.projectOpen(path);
      adoptProject(opened, false);
      setNotice(`Opened ${opened.name}`);
    } catch (reason) {
      setError(String(reason));
    }
  }, [adoptProject]);

  /** Play another take of the same clip. */
  const setClipTake = useCallback((clipId: string, index: number) => {
    mutate((prev) => ({
      ...prev,
      clips: prev.clips.map((clip) =>
        clip.id === clipId ? { ...clip, active_take: index } : clip
      ),
    }));
  }, [mutate]);

  const openClipMenu = useCallback(
    (clipId: string, trackId: string, x: number, y: number) => {
      setSelectedClip(clipId);
      setSelectedTrack(trackId);
      const current = projectRef.current;
      const clip = current?.clips.find((item) => item.id === clipId);
      const at = transport?.beats ?? 0;
      const splittable =
        !!current &&
        !!clip &&
        at - clip.start_beat > 0.05 &&
        at - clip.start_beat < clipLengthBeats(clip, current.tempo) - 0.05;
      setMenu({
        x,
        y,
        items: [
          { label: "Duplicate", onSelect: duplicateClip },
          { label: "Copy", onSelect: copyClip },
          {
            label: "Split at the playhead",
            onSelect: splitAtPlayhead,
            disabled: !splittable,
          },
          {
            label: "Stretch to twice as long",
            onSelect: () => setClipStretch(clipId, { stretch: 2 }),
            disabled: !clip || clip.kind === "midi",
          },
          {
            label: "Stretch to half as long",
            onSelect: () => setClipStretch(clipId, { stretch: 0.5 }),
            disabled: !clip || clip.kind === "midi",
          },
          {
            label: "Stretch back to normal",
            onSelect: () => setClipStretch(clipId, { stretch: 1 }),
            disabled: !clip || clip.kind === "midi",
          },
          {
            label: clip?.mode === "resample" ? "Mode: change pitch (on)" : "Mode: keep pitch (on)",
            onSelect: () =>
              setClipStretch(clipId, {
                mode: clip?.mode === "resample" ? "stretch" : "resample",
              }),
            disabled: !clip || clip.kind === "midi",
          },
          {
            label: clip?.follow_tempo ? "Follow tempo (on)" : "Follow tempo (off)",
            onSelect: () =>
              setClipStretch(clipId, {
                follow_tempo: !clip?.follow_tempo,
                source_tempo:
                  clip?.follow_tempo || !clip
                    ? clip?.source_tempo ?? 0
                    : current?.tempo ?? 0,
              }),
            disabled: !clip || clip.kind === "midi",
          },
          ...(clip && clip.takes && clip.takes.length > 1
            ? clip.takes.map((take, index) => ({
                label: `${index === (clip.active_take ?? 0) ? "• " : ""}Take ${index + 1}${
                  take.name ? ` · ${take.name}` : ""
                }`,
                onSelect: () => setClipTake(clipId, index),
              }))
            : []),
          { label: "Delete", onSelect: deleteClip, danger: true },
        ],
      });
    },
    [copyClip, deleteClip, duplicateClip, setClipStretch, setClipTake, splitAtPlayhead, transport?.beats]
  );

  /** Right-click a track row: mute, solo, colour, order, delete. */
  const openTrackMenu = useCallback(
    (trackId: string, x: number, y: number) => {
      setSelectedTrack(trackId);
      setMenu({
        x,
        y,
        items: [
          { label: "Mute", onSelect: () => toggleMute(trackId) },
          { label: "Solo", onSelect: () => toggleSolo(trackId) },
          { label: "Change colour", onSelect: () => openColor(trackId, x, y) },
          { label: "Move up", onSelect: () => moveTrack(trackId, -1) },
          { label: "Move down", onSelect: () => moveTrack(trackId, 1) },
          { label: "Delete track", onSelect: () => deleteTrack(trackId), danger: true },
        ],
      });
    },
    [openColor, cycleColor, deleteTrack, moveTrack, toggleMute, toggleSolo]
  );

  const importPath = useCallback(
    async (path: string, atBeat?: number, ontoTrack?: string) => {
      setBusy(true);
      try {
        const asset = await api.importAudio(path);
        const beats = atBeat ?? transport?.beats ?? 0;
        // Name the track the sample will land on, so a drop that falls back to
        // the first audio track says so instead of moving it silently.
        const landing =
          project?.tracks.find((t) => t.id === (ontoTrack ?? selectedTrack) && t.kind === "audio") ??
          project?.tracks.find((t) => t.kind === "audio");
        mutate((prev) => {
          const wanted = ontoTrack ?? selectedTrack;
          const existing = prev.tracks.find((t) => t.id === wanted && t.kind === "audio")
            ?? prev.tracks.find((t) => t.kind === "audio");
          const track = existing ?? makeTrack("audio", prev.tracks.length);
          const tracks = existing ? prev.tracks : [...prev.tracks, track];
          setSelectedTrack(track.id);
          const clip: Clip = {
            id: newId("clip"),
            track_id: track.id,
            media_id: asset.id,
            name: asset.name,
            start_beat: snapBeat(beats, snap, project?.time_sig),
            source_offset_sec: 0,
            duration_sec: asset.duration_sec,
            gain: 1,
          };
          return {
            ...prev,
            tracks,
            media: [...prev.media, asset],
            clips: [...prev.clips, clip],
          };
        });
        flashNotice(`placed ${asset.name}${landing ? ` on ${landing.name}` : " on a new audio track"}`);
        setError(null);
      } catch (e) {
        setError(String(e));
      } finally {
        setBusy(false);
      }
    },
    [mutate, selectedTrack, snap, transport?.beats, project, flashNotice]
  );


  // Files dropped from the file manager land on the lane and beat they were
  // dropped on. Several files are placed one after another from that point.
  const dropFiles = useCallback(
    async (paths: string[], trackId: string | null, beat: number) => {
      if (paths.length === 0) return;
      setBusy(true);
      const imported: MediaAsset[] = [];
      const refused: string[] = [];
      for (const path of paths) {
        try {
          imported.push(await api.importAudio(path));
        } catch (e) {
          const name = path.split("/").pop() ?? path;
          refused.push(`${name}: ${String(e)}`);
        }
      }
      if (imported.length > 0) {
        mutate((prev) => {
          const wanted = trackId
            ? prev.tracks.find((t) => t.id === trackId && t.kind === "audio")
            : undefined;
          const track = wanted ?? makeTrack("audio", prev.tracks.length);
          const tracks = wanted ? prev.tracks : [...prev.tracks, track];
          const secPerBeat = 60 / prev.tempo;
          let at = snapBeat(Math.max(0, beat), snap, project?.time_sig);
          const clips: Clip[] = [];
          for (const asset of imported) {
            clips.push({
              id: newId("clip"),
              track_id: track.id,
              media_id: asset.id,
              name: asset.name,
              start_beat: at,
              source_offset_sec: 0,
              duration_sec: asset.duration_sec,
              gain: 1,
            });
            at += asset.duration_sec / secPerBeat;
          }
          setSelectedTrack(track.id);
          setSelectedClip(clips[clips.length - 1].id);
          return {
            ...prev,
            tracks,
            media: [...prev.media, ...imported],
            clips: [...prev.clips, ...clips],
          };
        });
      }
      setBusy(false);
      flashNotice(
        refused.length > 0
          ? `not imported - ${refused.join("; ")}`
          : imported.length > 1
            ? `${imported.length} clips imported`
            : null
      );
    },
    [mutate, snap, flashNotice]
  );

  /** Load an audio file as the instrument's sampler source. */
  const loadSample = useCallback(
    async (trackId: string) => {
      try {
        const path = await api.pickAudioFile();
        if (!path) return;
        setBusy(true);
        const asset = await api.importAudio(path);
        mutate((prev) => ({
          ...prev,
          media: [...prev.media, asset],
          tracks: prev.tracks.map((track) =>
            track.id === trackId
              ? { ...track, sample: { media_id: asset.id, root_note: 60 } }
              : track
          ),
        }));
        flashNotice(`sample ${asset.name}`);
      } catch (e) {
        setError(String(e));
      } finally {
        setBusy(false);
      }
    },
    [mutate, flashNotice]
  );

  /** Put a plugin on a channel: from the browser's row, or a drop on a track. */
  const addPluginTo = useCallback(
    (channel: string, plugin: api.VstInfo) => {
      api
        .vstAdd(channel, plugin.path)
        .then(() => {
          const ref = {
            path: plugin.path,
            name: plugin.name,
            uid: plugin.uid,
            instrument: plugin.instrument,
            enabled: true,
            params: {},
            state: "",
          };
          if (channel === "master") mutate((p) => ({ ...p, master_vst: ref }));
          else {
            updateTrack(channel, { vst: ref });
            setSelectedTrack(channel);
          }
          setVstTarget(channel);
        })
        .catch((reason) => setError(String(reason)));
    },
    [mutate, updateTrack],
  );

  // One of SpicyLab's own instruments, from the browser's row or a drop on a
  // track: it sets the track's voice and leaves everything else alone.
  const applyDevice = useCallback(
    (trackId: string, device: SpicyDevice) => {
      const track = projectRef.current?.tracks.find((item) => item.id === trackId) ?? null;
      if (track === null || track.kind !== "instrument") {
        flashNotice(`${device.name} plays on an instrument track: drag it onto one`);
        return;
      }
      mutate((p) => ({
        ...p,
        tracks: p.tracks.map((item) =>
          item.id === trackId ? { ...item, synth: { ...item.synth, ...device.synth } } : item,
        ),
      }));
      setSelectedTrack(trackId);
      flashNotice(`${device.name} is playing ${track.name}`);
    },
    [mutate, flashNotice],
  );

  // One of SpicyLab's own effects, from the browser's row or a drop on a track:
  // it goes to the end of that channel's chain, switched on.
  const addEffectTo = useCallback(
    (channel: string, effect: SpicyEffect) => {
      const slot = newFxSlot(effect.kind);
      const track =
        channel === "master"
          ? null
          : projectRef.current?.tracks.find((item) => item.id === channel) ?? null;
      if (channel !== "master" && track === null) {
        flashNotice(`${effect.name} needs a channel to play on: pick a track first`);
        return;
      }
      mutate((p) =>
        channel === "master"
          ? { ...p, master_fx: [...p.master_fx, slot] }
          : {
              ...p,
              tracks: p.tracks.map((item) =>
                item.id === channel ? { ...item, fx: [...item.fx, slot] } : item,
              ),
            },
      );
      if (track !== null) setSelectedTrack(track.id);
      flashNotice(
        `${effect.name} added to ${track === null ? "the master bus" : track.name}`,
      );
    },
    [mutate, flashNotice],
  );

  // A row dragged out of the browser lands on whichever track it is dropped
  // on: a sample becomes a clip at that point in the timeline, a plugin goes
  // on that track's channel, an instrument takes the track over, an effect
  // joins the end of its chain.
  useEffect(() => {
    const onDrop = (event: Event) => {
      const detail = (
        event as CustomEvent<{
          x: number;
          y: number;
          payload:
            | { kind: "sample"; path: string }
            | { kind: "plugin"; plugin: api.VstInfo }
            | { kind: "device"; device: SpicyDevice }
            | { kind: "effect"; effect: SpicyEffect };
        }>
      ).detail;
      if (!detail) return;
      const under = document.elementFromPoint(detail.x, detail.y);
      const row = under?.closest<HTMLElement>("[data-track-id]");
      const trackId = row?.getAttribute("data-track-id") ?? null;
      if (trackId === null) return;
      if (detail.payload.kind === "device") {
        applyDevice(trackId, detail.payload.device);
        return;
      }
      if (detail.payload.kind === "effect") {
        addEffectTo(trackId, detail.payload.effect);
        return;
      }
      if (detail.payload.kind === "plugin") {
        addPluginTo(trackId, detail.payload.plugin);
        return;
      }
      const lane = under?.closest<HTMLElement>(".lane");
      let beat: number | undefined;
      if (lane) {
        const perBeat = Number(lane.getAttribute("data-ppb") ?? "0");
        if (perBeat > 0) {
          const rect = lane.getBoundingClientRect();
          beat = Math.max(0, (detail.x - rect.left) / perBeat);
        }
      }
      void importPath(detail.payload.path, beat, trackId);
    };
    window.addEventListener("spicylab:browser-drop", onDrop);
    return () => window.removeEventListener("spicylab:browser-drop", onDrop);
  }, [addPluginTo, applyDevice, addEffectTo, importPath]);

  const importClick = useCallback(async () => {
    try {
      const path = await api.pickAudioFile();
      if (path) await importPath(path);
    } catch (e) {
      setError(String(e));
    }
  }, [importPath]);

  // --about opens the licence panel on launch, for proofs
  useEffect(() => {
    api
      .launchAbout()
      .then((open) => {
        if (open) setAboutOpen(true);
      })
      .catch(() => undefined);
  }, []);

  // --export opens the export dialog on launch, for proofs
  useEffect(() => {
    api
      .launchExport()
      .then((open) => {
        if (open) setExportOpen(true);
      })
      .catch(() => undefined);
  }, []);

  // --history-demo: edit, undo, redo on a copy of the open project, then put
  // the real project back. Nothing is saved; the point is to see the stack work.
  useEffect(() => {
    let cancelled = false;
    const timers: number[] = [];
    api
      .launchHistoryDemo()
      .then((enabled) => {
        if (!enabled || cancelled) return;
        const original = projectRef.current;
        if (!original) return;
        const demo = new History<Project>();
        const edited: Project = {
          ...original,
          tracks: [
            ...original.tracks,
            makeTrack("audio", original.tracks.length),
          ],
        };
        const show = (next: Project, text: string) => {
          applyProject(next);
          flashNotice(text);
        };
        demo.push(original, false, Date.now());
        timers.push(
          window.setTimeout(() => {
            show(edited, `history check 1/3: edit, ${edited.tracks.length} tracks`);
            syncHistory();
          }, 1000)
        );
        timers.push(
          window.setTimeout(() => {
            const back = demo.undo(edited);
            if (back) show(back, `history check 2/3: undo, ${back.tracks.length} tracks`);
            syncHistory();
          }, 6000)
        );
        timers.push(
          window.setTimeout(() => {
            const again = demo.redo(original);
            if (again) show(again, `history check 3/3: redo, ${again.tracks.length} tracks`);
            syncHistory();
          }, 11000)
        );
        timers.push(
          window.setTimeout(() => {
            applyProject(original);
            syncHistory();
            flashNotice("history check done, project untouched");
          }, 16000)
        );
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
      timers.forEach((id) => window.clearTimeout(id));
    };
  }, [applyProject, flashNotice, syncHistory]);

  // --record-demo: arm the first audio track, record for a couple of seconds,
  // then stop. Runs the same handlers the buttons run, so whatever breaks for
  // him breaks here and lands in the status bar.
  useEffect(() => {
    let cancelled = false;
    const timers: number[] = [];
    api
      .launchRecordDemo()
      .then((enabled) => {
        if (!enabled || cancelled) return;
        timers.push(
          window.setTimeout(() => {
            const project = projectRef.current;
            if (!project) return;
            const track = project.tracks.find((item) => item.kind === "audio");
            if (!track) {
              flashNotice("record check: no audio track to arm");
              return;
            }
            setSelectedTrack(track.id);
            setArmed(track.id);
            flashNotice(`record check 1/3: armed ${track.name}, starting`);
            timers.push(
              window.setTimeout(() => {
                void onRecordRef.current?.();
                flashNotice("record check 2/3: recording 2 s");
                timers.push(
                  window.setTimeout(() => {
                    void onRecordRef.current?.();
                  }, 2200)
                );
              }, 400)
            );
          }, 2500)
        );
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
      timers.forEach((timer) => window.clearTimeout(timer));
    };
  }, [flashNotice]);

  // --octave-demo: put the first instrument track at +1 octave and select it,
  // so the keyboard's own labels can be checked against the setting.
  useEffect(() => {
    let cancelled = false;
    const timers: number[] = [];
    api
      .launchOctaveDemo()
      .then((enabled) => {
        if (!enabled || cancelled) return;
        timers.push(
          window.setTimeout(() => {
            const project = projectRef.current;
            if (!project) return;
            const track = project.tracks.find((item) => item.kind === "instrument");
            if (!track) return;
            setSelectedTrack(track.id);
            updateTrackRef.current?.(track.id, {
              synth: { ...track.synth, octave: 1 },
            });
            flashNotice("octave check: OCTAVE +1, the keyboard should start at C4");
          }, 2500)
        );
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
      timers.forEach((timer) => window.clearTimeout(timer));
    };
  }, [flashNotice]);

  // --zoom-demo: wheel over the arrangement at a fixed pointer and report the
  // beat that sat under the pointer before and after, so the anchoring can be
  // seen. Proof path; the real wheel is wired in Arrangement.
  useEffect(() => {
    let cancelled = false;
    const timers: number[] = [];
    api
      .launchZoomDemo()
      .then((enabled) => {
        if (!enabled || cancelled) return;
        const start = (el: HTMLElement) => {
        const pointerX = el.getBoundingClientRect().left + 420;
        const read = () => {
          const px = Number(el.dataset.pxPerBeat || "16");
          const offset = pointerX - el.getBoundingClientRect().left;
          return { px, beat: (el.scrollLeft + offset) / px };
        };
        const before = read();
        flashNotice(
          `zoom check 1/2: ${before.px.toFixed(1)} px/beat, beat ${before.beat.toFixed(2)} under the pointer`
        );
        for (let i = 1; i <= 8; i += 1) {
          timers.push(
            window.setTimeout(() => {
              el.dispatchEvent(
                new WheelEvent("wheel", {
                  deltaY: -120,
                  clientX: pointerX,
                  bubbles: true,
                  cancelable: true,
                })
              );
            }, 3000 + i * 220)
          );
        }
        timers.push(
          window.setTimeout(() => {
            const after = read();
            flashNotice(
              `zoom check 2/2: ${after.px.toFixed(1)} px/beat, beat ${after.beat.toFixed(2)} under the pointer (was ${before.beat.toFixed(2)})`
            );
          }, 3000 + 9 * 220)
        );
        };
        // the splash covers the app for the first moment; wait for the
        // arrangement to be in the DOM before wheeling over it
        const waitForScroller = (tries: number) => {
          const found = document.querySelector<HTMLElement>(
            "[data-arrangement-scroll]"
          );
          if (found) {
            start(found);
            return;
          }
          if (cancelled || tries > 60) return;
          timers.push(window.setTimeout(() => waitForScroller(tries + 1), 200));
        };
        waitForScroller(0);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
      timers.forEach((timer) => window.clearTimeout(timer));
    };
  }, [flashNotice]);

  // --tab instrument: select an instrument track so the dock can open on it
  useEffect(() => {
    api
      .launchTab()
      .then((tab) => {
        if (tab !== "instrument") return;
        const first = projectRef.current?.tracks.find((track) => track.kind === "instrument");
        if (first) setSelectedTrack(first.id);
      })
      .catch(() => undefined);
  }, []);

  // a second launch with a .spicy file hands it to this window
  useEffect(() => {
    let unlisten: (() => void) | undefined;
    let cancelled = false;
    listen<string>("spicylab://project-opened", (event) => {
      api
        .projectOpen(event.payload)
        .then((loaded) => {
          applyProject(loaded);
          setSaveState("saved");
        })
        .catch((e) => setError(String(e)));
    })
      .then((fn) => {
        if (cancelled) fn();
        else unlisten = fn;
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, [applyProject]);

  useEffect(() => {
    let alive = true;
    const timer = window.setTimeout(() => {
      void checkForUpdate().then((offer) => {
        if (alive && offer) setUpdateOffer(offer);
      });
    }, 2500);
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "SELECT" || target.isContentEditable)) {
        return;
      }
      if (event.code === "Space") {
        event.preventDefault();
        if (transport?.playing) void onStop();
        else void onPlay();
      } else if (event.key === "Delete" || event.key === "Backspace") {
        if (selectedClip) {
          event.preventDefault();
          deleteClip();
        }
      } else if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "d") {
        event.preventDefault();
        duplicateClip();
      } else if (event.key.toLowerCase() === "s" && !event.metaKey && !event.ctrlKey) {
        splitAtPlayhead();
      } else if (event.key.toLowerCase() === "q" && !event.metaKey && !event.ctrlKey) {
        event.preventDefault();
        quantizeClip();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [deleteClip, duplicateClip, onPlay, onStop, quantizeClip, selectedClip, splitAtPlayhead, transport?.playing]);

  /** The magnet: off means clips and notes move freely, on means the grid. */
  const applySnap = useCallback((mode: SnapMode) => {
    setSnap(mode);
    if (mode !== "off") setGrid(mode);
  }, []);
  const toggleSnap = useCallback(() => {
    applySnap(snap === "off" ? grid : "off");
  }, [applySnap, grid, snap]);
  const cycleSnap = useCallback(() => {
    const order: SnapMode[] = ["bar", "beat", "half"];
    const next = order[(Math.max(0, order.indexOf(grid)) + 1) % order.length];
    applySnap(next);
  }, [applySnap, grid]);

  const canSplit = (() => {
    const p = projectRef.current;
    if (!p || !selectedClip || transport === null) return false;
    const clip = p.clips.find((c) => c.id === selectedClip);
    if (!clip) return false;
    const relative = transport.beats - clip.start_beat;
    return relative > 0.05 && relative < clipLengthBeats(clip, p.tempo) - 0.05;
  })();

  /** Start a project from a template, once he has said where its file goes. */
  const createProject = useCallback(
    async (templateId: string, name: string) => {
      const template = TEMPLATES.find((item) => item.id === templateId);
      if (!template) return;
      try {
        const path = await api.pickNewProject(name);
        if (!path) {
          setNotice("New project cancelled");
          return;
        }
        const created = await api.projectNew(path, template.build());
        // A new project is not an edit of the old one: nothing to undo back to.
        history.current.clear();
        syncHistory();
        applyProject(created);
        setSelectedClip(null);
        setSelectedTrack(created.tracks[0]?.id ?? null);
        setSaveState("saved");
        setNewOpen(false);
        setNotice(`New project ${created.name}`);
        void api.transportState().then(setTransport).catch(() => undefined);
      } catch (reason) {
        setError(String(reason));
      }
    },
    [applyProject, syncHistory]
  );

  /** The app menu: what the app can do today, greyed out where it cannot yet. */
  const appMenu: MenuGroup[] = [
    {
      label: "File",
      items: [
        {
          label: "New project",
          onSelect: () => setNewOpen(true),
          hint: "Start empty or from a template",
        },
        { label: "Open project", onSelect: () => void openProjectFile() },
        { label: "Save", onSelect: saveNow, hint: "Save the project to its file" },
        {
          label: "Save a single-file copy",
          onSelect: () => void savePackedCopy(),
          hint: "One .spicy file with the samples inside it",
        },
        { label: "Import audio", onSelect: importClick, hint: "Bring an audio file in as a clip" },
        {
          label: "Import MIDI",
          onSelect: () => void importMidi(),
          hint: "Bring a MIDI file in as instrument channels",
        },
        {
          label: "Export MIDI",
          onSelect: () => void exportMidi(),
          hint: "Write the notes out as a MIDI file",
        },
        { label: "Export mix", onSelect: () => setExportOpen(true), hint: "Render the mix to a file" },
        {
          label: "Project details…",
          onSelect: () => setDetailsOpen(true),
          hint: "Title, artist, album, genre and the cover that goes in the export",
        },
      ],
    },
    {
      label: "Edit",
      items: [
        { label: "Undo", onSelect: undo, keys: "Ctrl+Z" },
        { label: "Redo", onSelect: redo, keys: "Ctrl+Shift+Z" },
        { label: "Cut", onSelect: () => { copyClip(); deleteClip(); }, disabled: !selectedClip, hint: "Copy the clip and remove it" },
        { label: "Copy", onSelect: copyClip, disabled: !selectedClip },
        { label: "Paste", onSelect: pasteClip, disabled: !clipboard.current },
        { label: "Delete", onSelect: deleteClip, disabled: !selectedClip, keys: "Del" },
        {
          label: "Select all",
          onSelect: selectAllClips,
          keys: "Ctrl+A",
          disabled: !project || project.clips.length === 0,
          hint: "Every clip in the arrangement",
        },
      ],
    },
    {
      label: "Add",
      items: [
        { label: "Instrument track", onSelect: () => addTrack("instrument") },
        { label: "Audio track", onSelect: () => addTrack("audio") },
        { label: "MIDI clip", disabled: true, hint: "Draw a clip on an instrument lane, or press + MIDI in the piano roll" },
        { label: "Load sample", onSelect: () => { if (selectedTrack) void loadSample(selectedTrack); }, disabled: !selectedTrack, hint: "Load a sample onto the selected instrument" },
      ],
    },
    {
      label: "View",
      items: [
        { label: "Mixer", onSelect: () => openDock("mixer") },
        { label: "Instrument", onSelect: () => openDock("keys") },
        { label: "Piano roll", onSelect: () => openDock("piano") },
        { label: "Browser", onSelect: () => openDock("browser") },
        { label: "Zoom in", onSelect: () => setPxPerBeat(Math.min(120, pxPerBeat * 1.3)) },
        { label: "Zoom out", onSelect: () => setPxPerBeat(Math.max(8, pxPerBeat / 1.3)) },
      ],
    },
    {
      label: "Options",
      items: [
        { label: "Setup wizard", onSelect: () => setSetupOpen(true), hint: "Audio, library and a starting project" },
        { label: "Audio device", onSelect: () => setSetupOpen(true), hint: "Output device, buffer size and the microphone" },
        { label: "Buffer size", onSelect: () => setSetupOpen(true), hint: "Audio block size, with the output device" },
        { label: "Mic input", onSelect: () => openOptions("audio"), hint: "Which capture device recording uses" },
        { label: "Metronome", onSelect: () => void setMetronome(!(transport?.metronome ?? false)) },
        { label: "Preferences…", onSelect: () => openOptions("menubar"), hint: "Menu bar shape and position, audio input, timeline zoom" },
        { label: "Tempo", disabled: true, hint: "Set it from the counter in the top bar" },
      ],
    },
    {
      label: "Help",
      items: [
        {
          label: "Keyboard shortcuts",
          onSelect: () => setShortcutsOpen(true),
          hint: "Every key SpicyLab listens for",
        },
        { label: "About SpicyLab", onSelect: () => setAboutOpen(true) },
      ],
    },
  ];

  const ready = project !== null && status !== null;

  if (!project) {
    // The project could not be read: say why instead of leaving him looking at
    // the logo forever. The engine has already tried the copy from the last save.
    return <Splash visible error={error ?? "Opening the project\u2026"} />;
  }

  const pianoClip = project
    ? project.clips.find((clip) => clip.id === selectedClip && isMidiClip(clip)) ?? null
    : null;
  const pianoTrack = pianoClip
    ? project?.tracks.find((track) => track.id === pianoClip.track_id) ?? null
    : null;
  // The clip the editor works on: the selected one, when it is an audio clip
  // whose file is still there.
  const editClip =
    project.clips.find((clip) => clip.id === selectedClip && !isMidiClip(clip)) ?? null;
  const editAsset = editClip
    ? project.media.find((item) => item.id === editClip.media_id) ?? null
    : null;

  return (
    <div className="app">
      <Splash visible={!ready} error={null} />
      {menuStyle === "strip" && menuPosition === "top" && <MenuStrip groups={appMenu} />}
      <TopBar
        projectName={project.name}
        saveState={saveState}
        transport={transport}
        meterDb={meterDb}
        onPlay={onPlay}
        onStop={onStop}
        loopOn={loopOn}
        onLoop={toggleLoop}
        onPrev={onPrev}
        onNext={onNext}
        onUndo={undo}
        onRedo={redo}
        canUndo={historyDepth.undo > 0}
        canRedo={historyDepth.redo > 0}
        onTempo={onTempo}
        timeSig={project.time_sig ?? DEFAULT_TIME_SIG}
        onMeter={onMeter}
        onTapTempo={onTapTempo}
        tapping={tapping}
        onExport={() => setExportOpen(true)}
        onImport={importClick}
        onSave={saveNow}
        menu={appMenu}
        onRecord={onRecord}
        recording={recording}
        countingIn={countingIn}
        countIn={countIn}
        onCountIn={(bars) => {
          setCountIn(bars);
          window.localStorage.setItem("spicylab.countin", String(bars));
        }}
        canRecord={!busy}
        recordHint={
          countingIn > 0
            ? `Counting in: ${countingIn} beat${countingIn > 1 ? "s" : ""} left, then recording starts. Press again to cancel.`
            : recording
            ? "Stop recording and put the take on the track"
            : !input
              ? "Record: no capture device yet, and pressing it looks for one again"
              : armed
                ? `Record onto the armed track (${input.device})`
                : `Record: starts on the selected audio track (${input.device})`
        }
        busy={busy}
        menuStyle={menuStyle}
      />
      {menuStyle === "strip" && menuPosition === "strip" && <MenuStrip groups={appMenu} />}
      {menu && (
        <ContextMenu
          x={menu.x}
          y={menu.y}
          items={menu.items}
          onClose={() => setMenu(null)}
        />
      )}
      <About open={aboutOpen} onClose={() => setAboutOpen(false)} />
      <Shortcuts open={shortcutsOpen} onClose={() => setShortcutsOpen(false)} />
      <Settings open={settingsOpen} onClose={() => setSettingsOpen(false)} />
      {updateOffer && (
        <UpdateNotice
          offer={updateOffer}
          onLater={() => {
            window.localStorage.setItem(SKIPPED_KEY, updateOffer.version.replace(/^v/i, ""));
            setUpdateOffer(null);
            flashNotice("Not now: the app stays as it is");
          }}
          onUpdate={() => {
            const offer = updateOffer;
            setUpdateOffer(null);
            if (offer.mode === "page") {
              void api
                .openReleasePage(offer.url)
                .then(() => flashNotice(`Opened the SpicyLab ${offer.version} download page`))
                .catch((e) => flashNotice("The download page could not open: " + String(e)));
              return;
            }
            flashNotice(`Downloading SpicyLab ${offer.version}`);
            void api.updateApply(offer.url).catch((e) => {
              flashNotice(
                "The update did not install: " + String(e) + " Opening the download page.",
              );
              void api.openReleasePage(releasePage(offer.version)).catch(() => undefined);
            });
          }}
        />
      )}
      <OpenFailed
        failure={openFailure}
        onRecover={() => {
          api
            .projectRecoverBackup()
            .then((restored) => {
              adoptProject(restored, false);
              setOpenFailure(null);
              setNotice(`Recovered ${restored.name} from its backup`);
            })
            .catch((e) => {
              setError(String(e));
              setOpenFailure(null);
            });
        }}
        onStartEmpty={() => {
          void api.projectDismissFailure().catch(() => undefined);
          setOpenFailure(null);
        }}
      />

      <Details
        open={detailsOpen}
        meta={project?.meta}
        onClose={() => setDetailsOpen(false)}
        onSave={(meta) => {
          mutate((prev) => ({ ...prev, meta }));
          setDetailsOpen(false);
          flashNotice("Project details saved");
        }}
      />

      <QuitConfirm
        open={quitAsk}
        onSave={() => void quitSave()}
        onDiscard={finishQuit}
        onCancel={() => setQuitAsk(false)}
      />
      {optionsOpen && (
        <Options
          initialCategory={optionsCategory}
          menuStyle={menuStyle}
          menuPosition={menuPosition}
          zoom={pxPerBeat}
          onPreviewStyle={setMenuStyle}
          onPreviewPosition={setMenuPosition}
          onPreviewZoom={setPxPerBeat}
          onApply={applyOptions}
          onCancel={cancelOptions}
        />
      )}
      <FxRack
        target={fxTarget}
        title={
          fxTarget === "master"
            ? "Master"
            : project?.tracks.find((t) => t.id === fxTarget)?.name ?? ""
        }
        slots={
          fxTarget === "master"
            ? project?.master_fx ?? []
            : project?.tracks.find((t) => t.id === fxTarget)?.fx ?? []
        }
        onSlots={(slots) => {
          if (fxTarget === "master") {
            mutate((p) => ({ ...p, master_fx: slots }));
          } else if (fxTarget !== null) {
            updateTrack(fxTarget, { fx: slots });
          }
        }}
        onClose={() => setFxTarget(null)}
      />
      {colorPick !== null && (
        <ColorPalette
          x={colorPick.x}
          y={colorPick.y}
          current={
            project?.tracks.find((track) => track.id === colorPick.id)?.color ?? TRACK_COLORS[0]
          }
          onPick={(color) => {
            updateTrack(colorPick.id, { color });
            setColorPick(null);
          }}
          onClose={() => setColorPick(null)}
        />
      )}
      <NewProject
        open={newOpen}
        onClose={() => setNewOpen(false)}
        onCreate={(templateId, name) => void createProject(templateId, name)}
      />
      <SetupWizard
        open={setupOpen && !openFailure}
        onClose={() => {
          setSetupOpen(false);
          setLibraryVersion((version) => version + 1);
        }}
        emptyProject={(project?.tracks.length ?? 0) === 0 && (project?.clips.length ?? 0) === 0}
        onStart={(kind) => {
          if (kind) addTrack(kind);
        }}
      />
      <PluginPanel
        channel={vstTarget}
        title={
          vstTarget === "master"
            ? "Master"
            : project?.tracks.find((track) => track.id === vstTarget)?.name ?? ""
        }
        plugin={
          vstTarget === "master"
            ? project?.master_vst ?? null
            : project?.tracks.find((track) => track.id === vstTarget)?.vst ?? null
        }
        onChanged={() => {
          dirtyRef.current = true;
        }}
        onClose={() => setVstTarget(null)}
        onBypass={(on) => {
          if (vstTarget === null) return;
          api.vstSetEnabled(vstTarget, on).catch(() => undefined);
          const current =
            vstTarget === "master"
              ? project?.master_vst
              : project?.tracks.find((track) => track.id === vstTarget)?.vst;
          if (!current) return;
          const next = { ...current, enabled: on };
          if (vstTarget === "master") mutate((p) => ({ ...p, master_vst: next }));
          else updateTrack(vstTarget, { vst: next });
        }}
        onRemove={() => {
          if (vstTarget === null) return;
          api.vstRemove(vstTarget).catch(() => undefined);
          if (vstTarget === "master") mutate((p) => ({ ...p, master_vst: null }));
          else updateTrack(vstTarget, { vst: null });
          setVstTarget(null);
        }}
      />
      <Export
        open={exportOpen}
        busy={busy}
        onClose={() => setExportOpen(false)}
        onExport={runExport}
      />
      <Toolbar
        pxPerBeat={pxPerBeat}
        setPxPerBeat={setPxPerBeat}
        snap={snap}
        grid={grid}
        onToggleSnap={toggleSnap}
        onCycleSnap={cycleSnap}
        selectedClip={selectedClip}
        canSplit={canSplit}
        onAddTrack={addTrack}
        onSplit={splitAtPlayhead}
        onDuplicate={duplicateClip}
        onDeleteClip={deleteClip}
        onQuantize={quantizeClip}
      />
      <main className="main">
        <TrackHeaders
          tracks={project.tracks}
          selectedTrack={selectedTrack}
          onSelect={setSelectedTrack}
          onRename={renameTrack}
          onColor={openColor}
          onMute={toggleMute}
          onSolo={toggleSolo}
          onDelete={deleteTrack}
          onMove={moveTrack}
          onReorder={reorderTracks}
          armed={armed}
          onAutomation={(id) => {
            const track = project?.tracks.find((t) => t.id === id);
            if (track) updateTrack(id, { show_automation: !track.show_automation });
          }}
          onArm={(id) => setArmed((current) => (current === id ? null : id))}
          onFx={(id) => setFxTarget(id)}
          onFreeze={freezeTrack}
          onAdd={addTrack}
          onTrackMenu={openTrackMenu}
        />
        <Arrangement
          loop={{ on: loopOn, start: loopRange.start, end: loopRange.end }}
          onLoopRegion={setLoopRegion}
          project={project}
          transport={transport}
          pxPerBeat={pxPerBeat}
          onTempoChanges={(changes: import("./lib/types").TempoChange[]) =>
            mutate((p) => ({ ...p, tempo_changes: changes }))
          }
          markers={project?.markers ?? []}
          onMarkers={(markers) => mutate((prev) => ({ ...prev, markers }))}
          sections={project?.sections ?? []}
          onSections={(sections) => mutate((prev) => ({ ...prev, sections }))}
          onAutomation={(trackId, points) => {
            const track = project?.tracks.find((t) => t.id === trackId);
            if (!track) return;
            const param = track.auto_param ?? "gain";
            const others = track.automation.filter((lane) => lane.param !== param);
            updateTrack(trackId, {
              // An emptied lane is dropped, so a track with no points carries
              // nothing in the file.
              automation: points.length === 0 ? others : [...others, { param, points }],
            });
          }}
          onAutoParam={(trackId, param) => showLane(trackId, param)}
        onZoom={setPxPerBeat}
          snap={snap}
          selectedClip={selectedClip}
          selectedClips={selectedClips}
          selectedTrack={selectedTrack}
          onSelectClip={(id, additive) => {
            selectClip(id, additive === true);
            // Choosing a clip puts the editor on that clip, not on the sample
            // that was loaded before it.
            if (id !== null) setBrowserPick(null);
          }}
          onSelectClips={(ids) => setSelectedClips(ids)}
          onSelectTrack={setSelectedTrack}
          onSeek={onSeek}
          onMoveClip={moveClip}
          onTrimClip={trimClip}
          onDropFiles={dropFiles}
          onCreateMidi={createMidiClip}
          onClipMenu={openClipMenu}
        />
      </main>
      {menuStyle === "strip" && menuPosition === "bottom" && <MenuStrip groups={appMenu} />}
      <Mixer
        project={project}
        selectedTrack={selectedTrack}
        meters={meters}
        masterDb={masterDb}
        tab={dockTab}
        open={dockOpen}
        onToggleOpen={() => setDockOpen((value) => !value)}
        onRoute={routeTrack}
        onSend={toggleSend}
        onTab={openDock}
        pianoClip={pianoClip}
        pianoTrack={pianoTrack}
        playheadBeat={transport?.beats ?? 0}
        pxPerBeat={pxPerBeat}
        snap={snap}
        grid={grid}
        onToggleSnap={toggleSnap}
        onCycleSnap={cycleSnap}
        onNotes={updateNotes}
        onSelectTrack={setSelectedTrack}
        onUpdateTrack={updateTrack}
        onMasterGain={setMasterGain}
        onSample={(path) => {
          void importPath(path);
        }}
        onDevice={applyDevice}
        onEffect={addEffectTo}
        libraryVersion={libraryVersion}
        browserPick={browserPick}
        onPick={setBrowserPick}
        editClip={editClip}
        editAsset={editAsset}
        onApplyEdit={applyEdit}
        onUpdateClip={updateClip}
        onShowLane={showLane}
        onNotice={flashNotice}
        onFx={(target) => setFxTarget(target)}
        onRemoveVst={(target) => {
          api.vstRemove(target).catch(() => undefined);
          if (target === "master") mutate((p) => ({ ...p, master_vst: null }));
          else updateTrack(target, { vst: null });
          setVstTarget(null);
        }}
        onVst={(target) => {
          const loaded =
            target === "master"
              ? project?.master_vst
              : project?.tracks.find((track) => track.id === target)?.vst;
          // A channel with a plugin opens its panel; an empty one sends you to
          // the browser to pick something.
          if (loaded) setVstTarget(target);
          else openDock("browser");
        }}
        onAddPlugin={addPluginTo}
        onLoadSample={loadSample}
        onNoteOn={noteOn}
        onNoteOff={noteOff}
        heldNotes={heldNotes}
      />
      <StatusBar
        metronome={metronome}
        onToggleMetronome={toggleMetronome}
        status={status}
        error={error}
        notice={notice}
        hint={hint}
        testTone={transport?.test_tone ?? false}
        onToggleTestTone={onToggleTestTone}
      />
    </div>
  );
}
