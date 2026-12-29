import { useEffect, useMemo, useRef, useState } from "react";
import {
  MagnifyingGlass,
  Plugs,
  ArrowClockwise,
  Waveform,
  Plus,
  PianoKeys,
  SlidersHorizontal,
} from "@phosphor-icons/react";
import * as api from "../lib/api";
import type { AutoParam, Clip, MediaAsset, Track } from "../lib/types";
import { SPICY_EFFECTS, SPICY_INSTRUMENTS, deviceOf } from "../lib/devices";
import type { SpicyDevice, SpicyEffect } from "../lib/devices";
import { ACTION_WEIGHT } from "../lib/icons";
import { savedDevices, savedLibrary, savedSeen } from "./SetupWizard";
import ClipEditor from "./ClipEditor";
import type { ApplyTarget } from "./ClipEditor";

type Props = {
  selectedTrack: Track | null;
  /** Put a plugin on a channel: a track id, or "master". */
  onAdd: (channel: string, plugin: api.VstInfo) => void;
  /** Drop a sample onto the timeline as a clip. */
  onSample: (path: string) => void;
  /** Load one of SpicyLab's own instruments on a track. */
  onDevice: (trackId: string, device: SpicyDevice) => void;
  /** Put one of SpicyLab's own effects on a channel: a track id, or "master". */
  onEffect: (channel: string, effect: SpicyEffect) => void;
  /** Changes when the setup wizard closes, so the shelves re-read the library. */
  libraryVersion: number;
  /** The sample the editor is working on, when one was clicked. */
  pick: api.SampleEntry | null;
  onPick: (sample: api.SampleEntry | null) => void;
  /** The track a new clip from a sample will land on. */
  landingTrack: Track | null;
  /** The audio clip selected on the timeline, and its file. */
  clip: Clip | null;
  clipAsset: MediaAsset | null;
  /** Hand the clip editor's rendered audio to the project. */
  onApplyEdit: (asset: MediaAsset, target: ApplyTarget) => void;
  onUpdateClip: (clipId: string, patch: Partial<Clip>, coalesce?: boolean) => void;
  onShowLane: (trackId: string, param: AutoParam) => void;
  onNotice: (text: string | null) => void;
};

type DragPayload =
  | { kind: "sample"; path: string }
  | { kind: "plugin"; plugin: api.VstInfo }
  | { kind: "device"; device: SpicyDevice }
  | { kind: "effect"; effect: SpicyEffect };

/**
 * The browser: everything a project is built from, in four shelves. SpicyLab's
 * own instruments and effects, the sample packs that ship with the app, and the
 * VST3 plugins on the machine. A single click on a sample loads it into the clip
 * editor on the right, which never touches the timeline until an edit is
 * applied. Dragging a row onto a track puts it there, and the + adds a sample at
 * the playhead without a drag.
 */
export default function Browser({
  selectedTrack,
  onAdd,
  onSample,
  onDevice,
  onEffect,
  libraryVersion,
  pick,
  onPick,
  landingTrack,
  clip,
  clipAsset,
  onApplyEdit,
  onUpdateClip,
  onShowLane,
  onNotice,
}: Props) {
  const [plugins, setPlugins] = useState<api.VstInfo[] | null>(null);
  const [samples, setSamples] = useState<api.SampleEntry[] | null>(null);
  const [sampleError, setSampleError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Dragging a row out of the browser: the payload is held here, a ghost
  // follows the pointer, and the track row under it is outlined.
  const dragRef = useRef<{
    x: number;
    y: number;
    label: string;
    payload: DragPayload;
    onClick: () => void;
  } | null>(null);
  const movedRef = useRef(false);
  const ghostRef = useRef<HTMLDivElement | null>(null);
  const hoverRef = useRef<HTMLElement | null>(null);

  const [report, setReport] = useState<api.ScanReport | null>(null);

  const takeReport = (next: api.ScanReport) => {
    setReport(next);
    setPlugins(next.plugins);
  };

  const scan = () => {
    setBusy(true);
    setError(null);
    api
      .vstScanReport()
      .then(takeReport)
      .catch((reason) => setError(String(reason)))
      .finally(() => setBusy(false));
  };

  const addFolder = () => {
    setBusy(true);
    setError(null);
    api
      .vstAddFolder()
      .then(takeReport)
      .catch((reason) => setError(String(reason)))
      .finally(() => setBusy(false));
  };

  useEffect(scan, []);

  useEffect(() => {
    api
      .listSamples()
      .then(setSamples)
      .catch((reason) => {
        setSampleError(String(reason));
        setSamples([]);
      });
  }, []);

  // -- drag out of the browser -------------------------------------------
  const startDrag = (
    event: React.PointerEvent,
    label: string,
    payload: DragPayload,
    onClick: () => void,
  ) => {
    if (event.button !== 0) return;
    dragRef.current = { x: event.clientX, y: event.clientY, label, payload, onClick };
    movedRef.current = false;
  };

  useEffect(() => {
    const clear = () => {
      hoverRef.current?.classList.remove("drop-target");
      hoverRef.current = null;
      if (ghostRef.current !== null) {
        ghostRef.current.remove();
        ghostRef.current = null;
      }
    };
    const move = (event: PointerEvent) => {
      const state = dragRef.current;
      if (state === null) return;
      if (
        !movedRef.current &&
        Math.abs(event.clientX - state.x) + Math.abs(event.clientY - state.y) < 6
      ) {
        return;
      }
      movedRef.current = true;
      if (ghostRef.current === null) {
        const ghost = document.createElement("div");
        ghost.className = "drag-ghost";
        ghost.textContent = state.label;
        document.body.appendChild(ghost);
        ghostRef.current = ghost;
      }
      const ghost = ghostRef.current;
      if (ghost !== null) {
        ghost.style.left = `${event.clientX + 14}px`;
        ghost.style.top = `${event.clientY + 12}px`;
      }
      const under = document.elementFromPoint(event.clientX, event.clientY);
      const row = under?.closest<HTMLElement>("[data-track-id]") ?? null;
      if (row !== hoverRef.current) {
        hoverRef.current?.classList.remove("drop-target");
        row?.classList.add("drop-target");
        hoverRef.current = row;
      }
    };
    const up = (event: PointerEvent) => {
      const state = dragRef.current;
      if (state === null) return;
      const dragged = movedRef.current;
      dragRef.current = null;
      movedRef.current = false;
      clear();
      if (!dragged) {
        state.onClick();
        return;
      }
      window.dispatchEvent(
        new CustomEvent("spicylab:browser-drop", {
          detail: { x: event.clientX, y: event.clientY, payload: state.payload },
        }),
      );
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    return () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      clear();
    };
  }, []);

  // -- lists --------------------------------------------------------------
  const shown = useMemo(() => {
    // The setup wizard decides which plugins appear here; with no choice saved
    // yet, everything the machine has is offered. A plugin installed after that
    // choice was made was never ticked off in the wizard, so it is offered too
    // instead of staying invisible until the wizard runs again.
    const library = savedLibrary();
    const seen = savedSeen();
    const list = (plugins ?? []).filter(
      (plugin) =>
        library === null ||
        library.includes(plugin.uid) ||
        seen === null ||
        !seen.includes(plugin.uid),
    );
    const needle = query.trim().toLowerCase();
    if (needle === "") return list;
    return list.filter(
      (plugin) =>
        plugin.name.toLowerCase().includes(needle) ||
        plugin.vendor.toLowerCase().includes(needle) ||
        plugin.category.toLowerCase().includes(needle),
    );
  }, [plugins, query, libraryVersion]);

  const deviceShown = useMemo(() => {
    // The setup wizard decides which of SpicyLab's own devices appear here.
    const library = savedDevices();
    const list = SPICY_INSTRUMENTS.filter(
      (device) => library === null || library.includes(device.id),
    );
    const needle = query.trim().toLowerCase();
    if (needle === "") return list;
    return list.filter(
      (device) =>
        device.name.toLowerCase().includes(needle) ||
        device.blurb.toLowerCase().includes(needle),
    );
  }, [query, libraryVersion]);

  const effectShown = useMemo(() => {
    const library = savedDevices();
    const list = SPICY_EFFECTS.filter(
      (effect) => library === null || library.includes(effect.id),
    );
    const needle = query.trim().toLowerCase();
    if (needle === "") return list;
    return list.filter(
      (effect) =>
        effect.name.toLowerCase().includes(needle) ||
        effect.blurb.toLowerCase().includes(needle),
    );
  }, [query, libraryVersion]);

  const sampleShown = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const list = samples ?? [];
    if (needle === "") return list;
    return list.filter(
      (sample) =>
        sample.name.toLowerCase().includes(needle) || sample.pack.toLowerCase().includes(needle),
    );
  }, [samples, query]);

  const destination = selectedTrack ? selectedTrack.name : "the master bus";

  // SpicyLab's own instruments go on an instrument track; the row of whichever
  // one that track plays now stays outlined.
  const deviceTarget =
    selectedTrack && selectedTrack.kind === "instrument" ? selectedTrack.id : null;
  const deviceOn = selectedTrack ? (deviceOf(selectedTrack.synth)?.id ?? null) : null;

  // Effects go on any channel: the selected track, or the master bus when no
  // track is selected. The row outlines every effect that channel already has.
  const effectTarget = selectedTrack?.id ?? "master";
  const effectOn = new Set(
    (selectedTrack ? selectedTrack.fx : []).map((slot) => slot.kind),
  );

  return (
    <div className="browser">
      <div className="browser-main">
        <div className="browser-bar">
          <span className="browser-title">Browser</span>
          <label className="browser-search">
            <MagnifyingGlass size={12} weight={ACTION_WEIGHT} />
            <input
              value={query}
              placeholder="Search instruments, effects, samples and plugins"
              onChange={(event) => setQuery(event.target.value)}
              spellCheck={false}
            />
          </label>
          <button className="abtn" onClick={scan} disabled={busy} title="Scan the VST3 folders again">
            <ArrowClockwise size={11} weight={ACTION_WEIGHT} />
            {busy ? "Scanning" : "Rescan"}
          </button>
          <span className="browser-dest">Drag onto a track, or adds to {destination}</span>
        </div>

        {report && (
          <div className="browser-scan">
            <span className="browser-dest">
              {report.plugins.length} VST3 plugin{report.plugins.length === 1 ? "" : "s"} in{" "}
              {report.folders.filter((folder) => folder.exists).length} folder
              {report.folders.filter((folder) => folder.exists).length === 1 ? "" : "s"}
            </span>
            {report.folders.map((folder) => (
              <span
                className={`scan-folder${folder.exists ? "" : " missing"}`}
                key={folder.path}
                title={folder.exists ? `${folder.found} found in ${folder.path}` : `${folder.path} is not on this machine`}
              >
                {folder.path}
                <b>{folder.exists ? folder.found : "not there"}</b>
              </span>
            ))}
            <button className="tiny" onClick={addFolder} disabled={busy} title="Scan one more folder">
              Add folder
            </button>
          </div>
        )}

        <div className="browser-samples">
          <span className="browser-title">Instruments</span>
          <span className="browser-dest">
            {deviceTarget !== null
              ? `SpicyLab's own: drag one onto a track, or click to load it on ${selectedTrack?.name}`
              : "SpicyLab's own: drag one onto an instrument track to play it"}
          </span>
        </div>

        {deviceShown.length > 0 && (
          <div className="browser-list">
            {deviceShown.map((device) => (
              <div
                key={device.id}
                className={`browser-row device-row${deviceOn === device.id ? " on" : ""}`}
                role="button"
                tabIndex={0}
                title={
                  deviceTarget !== null
                    ? `${device.blurb}. Drag onto a track, or click to load it on ${selectedTrack?.name}`
                    : `${device.blurb}. An instrument plays on an instrument track: drag it onto one`
                }
                onPointerDown={(event) => {
                  startDrag(event, device.name, { kind: "device", device }, () => {
                    if (deviceTarget === null) {
                      onNotice(`${device.name} plays on an instrument track: drag it onto one`);
                      return;
                    }
                    onDevice(deviceTarget, device);
                  });
                }}
                onKeyDown={(event) => {
                  if (deviceTarget === null) return;
                  if (event.key === "Enter" || event.key === " ") {
                    onDevice(deviceTarget, device);
                  }
                }}
              >
                <PianoKeys size={13} weight={ACTION_WEIGHT} />
                <span className="browser-name">{device.name}</span>
                <span className="browser-vendor">SpicyLab</span>
                <span className="browser-kind">Instrument</span>
              </div>
            ))}
          </div>
        )}

        <div className="browser-samples">
          <span className="browser-title">Effects</span>
          <span className="browser-dest">
            SpicyLab's own: drag one onto a track, or click to add it to {destination}
          </span>
        </div>

        {effectShown.length > 0 && (
          <div className="browser-list">
            {effectShown.map((effect) => (
              <div
                key={effect.id}
                className={`browser-row device-row${effectOn.has(effect.kind) ? " on" : ""}`}
                role="button"
                tabIndex={0}
                title={`${effect.blurb}. Drag onto a track, or click to add it to ${
                  effectTarget === "master" ? "the master bus" : selectedTrack?.name
                }`}
                onPointerDown={(event) => {
                  startDrag(event, effect.name, { kind: "effect", effect }, () =>
                    onEffect(effectTarget, effect),
                  );
                }}
                onKeyDown={(event) => {
                  if (event.key === "Enter" || event.key === " ") onEffect(effectTarget, effect);
                }}
              >
                <SlidersHorizontal size={13} weight={ACTION_WEIGHT} />
                <span className="browser-name">{effect.name}</span>
                <span className="browser-vendor">SpicyLab</span>
                <span className="browser-kind">Effect</span>
              </div>
            ))}
          </div>
        )}

        <div className="browser-samples">
          <span className="browser-title">Samples</span>
          {sampleError && <span className="browser-note error">{sampleError}</span>}
          {samples === null && !sampleError && (
            <span className="browser-note">Reading the sample packs…</span>
          )}
          {samples !== null && samples.length === 0 && !sampleError && (
            <span className="browser-note">No sample packs found beside the app.</span>
          )}
          {sampleShown.length > 0 && (
            <span className="browser-dest">
              Click to edit it, drag it or + to put it on a track as it is
            </span>
          )}
        </div>

        {sampleShown.length > 0 && (
          <div className="browser-list">
            {sampleShown.map((sample) => (
              <div
                key={sample.path}
                className={`browser-row sample-row${pick?.path === sample.path ? " on" : ""}`}
                role="button"
                tabIndex={0}
                title={`${sample.pack}: ${sample.name}`}
                onPointerDown={(event) => {
                  // The + sits inside the row, so the press itself decides what
                  // a click means: the row loads the sample, the + places it.
                  const adding = (event.target as HTMLElement).closest(".sample-add") !== null;
                  startDrag(
                    event,
                    sample.name.replace(/\.(wav|mp3|m4a|aac|ogg|oga|opus|flac|aif|aiff)$/i, ""),
                    { kind: "sample", path: sample.path },
                    adding ? () => onSample(sample.path) : () => onPick(sample),
                  );
                }}
                onKeyDown={(event) => {
                  if (event.key === "Enter" || event.key === " ") onPick(sample);
                }}
              >
                <Waveform size={13} weight={ACTION_WEIGHT} />
                <span className="browser-name">{sample.name.replace(/\.(wav|mp3|m4a|aac|ogg|oga|opus|flac|aif|aiff)$/i, "")}</span>
                <span className="browser-vendor">{sample.pack}</span>
                <span className="browser-kind">
                  {Math.max(1, Math.round(sample.bytes / 1024))} KB
                </span>
                <span className="sample-add" title="Put this sample on the timeline">
                  <Plus size={11} weight="bold" />
                </span>
              </div>
            ))}
          </div>
        )}

        <p className="browser-note">
          Every sample here is CC0: no attribution, no royalties. Provenance for each one is in
          samples/LICENCES.md.
        </p>

        <div className="browser-samples">
          <span className="browser-title">Plugins</span>
          <span className="browser-dest">
            VST3 on this machine: drag onto a track, or click to add to {destination}
          </span>
        </div>

        {error && <p className="browser-note error">{error}</p>}

        {plugins === null && !error && <p className="browser-note">Reading the VST3 folders…</p>}

        {plugins !== null && plugins.length === 0 && (
          <p className="browser-note">
            No VST3 plugins in the folders above. Add the folder yours live in, or install one and
            rescan.
          </p>
        )}

        {plugins !== null && plugins.length > 0 && shown.length === 0 && !query.trim() && (
          <p className="browser-note">
            Every VST3 plugin on this machine is hidden by the library choice: Options, then Setup
            wizard, to tick it back on.
          </p>
        )}

        {shown.length > 0 && (
          <div className="browser-list">
            {shown.map((plugin) => {
              const target = plugin.instrument
                ? selectedTrack?.id ?? null
                : selectedTrack?.id ?? "master";
              const why =
                target === null
                  ? "Pick a track first: this is an instrument"
                  : `Add to ${target === "master" ? "the master bus" : selectedTrack?.name}, or drag onto a track`;
              return (
                <button
                  key={`${plugin.uid}-${plugin.path}`}
                  className="browser-row"
                  disabled={target === null}
                  title={why}
                  onPointerDown={(event) => {
                    if (target === null) return;
                    startDrag(
                      event,
                      plugin.name,
                      { kind: "plugin", plugin },
                      () => onAdd(target, plugin),
                    );
                  }}
                >
                  <Plugs size={13} weight={ACTION_WEIGHT} />
                  <span className="browser-name">{plugin.name}</span>
                  <span className="browser-vendor">{plugin.vendor}</span>
                  <span className="browser-kind">
                    {plugin.instrument ? "Instrument" : "Effect"}
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </div>

      <ClipEditor
        sample={pick}
        clip={clip}
        asset={clipAsset}
        track={landingTrack}
        onApply={onApplyEdit}
        onUpdateClip={onUpdateClip}
        onShowLane={onShowLane}
        onClose={() => onPick(null)}
        onNotice={onNotice}
      />
    </div>
  );
}
