import { useEffect, useMemo, useRef, useState } from "react";
import { MagnifyingGlass, Plugs, ArrowClockwise, Waveform, Play, Stop, Plus } from "@phosphor-icons/react";
import { convertFileSrc } from "@tauri-apps/api/core";
import * as api from "../lib/api";
import type { Track } from "../lib/types";
import { ACTION_WEIGHT } from "../lib/icons";
import { savedLibrary } from "./SetupWizard";

type Props = {
  selectedTrack: Track | null;
  /** Put a plugin on a channel: a track id, or "master". */
  onAdd: (channel: string, plugin: api.VstInfo) => void;
  /** Drop a sample onto the timeline as a clip. */
  onSample: (path: string) => void;
};

type DragPayload =
  | { kind: "sample"; path: string }
  | { kind: "plugin"; plugin: api.VstInfo };

const PEAKS = 260;

/**
 * The browser's two shelves: the VST3 plugins on the machine, and the sample
 * packs that ship with the app. A single click on a sample auditions it in the
 * panel on the right and draws its waveform; it never touches the timeline.
 * Dragging a row onto a track puts it there, and the + does the same without a
 * drag.
 */
export default function Browser({ selectedTrack, onAdd, onSample }: Props) {
  const [plugins, setPlugins] = useState<api.VstInfo[] | null>(null);
  const [samples, setSamples] = useState<api.SampleEntry[] | null>(null);
  const [sampleError, setSampleError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const [picked, setPicked] = useState<api.SampleEntry | null>(null);
  const [peaks, setPeaks] = useState<number[] | null>(null);
  const [seconds, setSeconds] = useState<number | null>(null);
  const [rate, setRate] = useState<number | null>(null);
  const [channels, setChannels] = useState<number | null>(null);
  const [playing, setPlaying] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);

  const ctxRef = useRef<AudioContext | null>(null);
  const sourceRef = useRef<AudioBufferSourceNode | null>(null);
  const bufferRef = useRef<AudioBuffer | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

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

  const scan = () => {
    setBusy(true);
    setError(null);
    api
      .vstScan()
      .then((list) => setPlugins(list))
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

  // -- preview ------------------------------------------------------------
  const context = () => {
    if (ctxRef.current === null) {
      ctxRef.current = new AudioContext();
    }
    return ctxRef.current;
  };

  const stopPreview = () => {
    if (sourceRef.current !== null) {
      try {
        sourceRef.current.stop();
      } catch {
        // already stopped
      }
      sourceRef.current = null;
    }
    setPlaying(false);
  };

  useEffect(() => () => stopPreview(), []);

  const play = () => {
    const buffer = bufferRef.current;
    if (buffer === null) return;
    const ctx = context();
    void ctx.resume();
    stopPreview();
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(ctx.destination);
    source.onended = () => {
      if (sourceRef.current === source) {
        sourceRef.current = null;
        setPlaying(false);
      }
    };
    source.start();
    sourceRef.current = source;
    setPlaying(true);
  };

  const audition = (sample: api.SampleEntry) => {
    setPicked(sample);
    setPreviewError(null);
    setPeaks(null);
    setSeconds(null);
    setRate(null);
    setChannels(null);
    bufferRef.current = null;
    stopPreview();
    fetch(convertFileSrc(sample.path))
      .then((response) => response.arrayBuffer())
      .then((data) => context().decodeAudioData(data))
      .then((buffer) => {
        bufferRef.current = buffer;
        setSeconds(buffer.duration);
        setRate(buffer.sampleRate);
        setChannels(buffer.numberOfChannels);
        const data = buffer.getChannelData(0);
        const step = Math.max(1, Math.floor(data.length / PEAKS));
        const out: number[] = [];
        for (let i = 0; i < PEAKS; i += 1) {
          let peak = 0;
          const from = i * step;
          for (let j = from; j < Math.min(from + step, data.length); j += 1) {
            const value = Math.abs(data[j]);
            if (value > peak) peak = value;
          }
          out.push(peak);
        }
        setPeaks(out);
        play();
      })
      .catch((reason) => setPreviewError(String(reason)));
  };

  useEffect(() => {
    const canvas = canvasRef.current;
    if (canvas === null || peaks === null) return;
    const ratio = window.devicePixelRatio || 1;
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    canvas.width = Math.max(1, Math.round(width * ratio));
    canvas.height = Math.max(1, Math.round(height * ratio));
    const ctx = canvas.getContext("2d");
    if (ctx === null) return;
    ctx.scale(ratio, ratio);
    ctx.clearRect(0, 0, width, height);
    ctx.fillStyle = "#131211";
    ctx.fillRect(0, 0, width, height);
    const mid = height / 2;
    const bar = width / peaks.length;
    ctx.fillStyle = "#c8c2b6";
    peaks.forEach((peak, index) => {
      const h = Math.max(1, peak * (height - 6));
      ctx.fillRect(index * bar, mid - h / 2, Math.max(1, bar - 1), h);
    });
    ctx.fillStyle = "rgba(217, 56, 47, 0.5)";
    ctx.fillRect(0, mid, width, 1);
  }, [peaks]);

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
    // yet, everything the machine has is offered.
    const library = savedLibrary();
    const list = (plugins ?? []).filter(
      (plugin) => library === null || library.includes(plugin.uid),
    );
    const needle = query.trim().toLowerCase();
    if (needle === "") return list;
    return list.filter(
      (plugin) =>
        plugin.name.toLowerCase().includes(needle) ||
        plugin.vendor.toLowerCase().includes(needle) ||
        plugin.category.toLowerCase().includes(needle),
    );
  }, [plugins, query]);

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

  return (
    <div className="browser">
      <div className="browser-main">
        <div className="browser-bar">
          <span className="browser-title">Plugins</span>
          <label className="browser-search">
            <MagnifyingGlass size={12} weight={ACTION_WEIGHT} />
            <input
              value={query}
              placeholder="Search plugins and samples"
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

        {error && <p className="browser-note error">{error}</p>}

        {plugins === null && !error && <p className="browser-note">Reading the VST3 folders…</p>}

        {plugins !== null && plugins.length === 0 && (
          <p className="browser-note">
            No VST3 plugins found. SpicyLab looks in <b>~/.vst3</b> and <b>/usr/lib/vst3</b>.
          </p>
        )}

        {shown.length > 0 && (
          <div className="browser-list">
            {shown.map((plugin) => {
              const target = plugin.instrument ? selectedTrack?.id ?? null : selectedTrack?.id ?? "master";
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
                  <span className="browser-kind">{plugin.instrument ? "Instrument" : "Effect"}</span>
                </button>
              );
            })}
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
              Click to hear it, drag it or + to put it on a track
            </span>
          )}
        </div>

        {sampleShown.length > 0 && (
          <div className="browser-list">
            {sampleShown.map((sample) => (
              <div
                key={sample.path}
                className={`browser-row sample-row${picked?.path === sample.path ? " on" : ""}`}
                role="button"
                tabIndex={0}
                title={`${sample.pack}: ${sample.name}`}
                onPointerDown={(event) => {
                  startDrag(
                    event,
                    sample.name.replace(/\.wav$/i, ""),
                    { kind: "sample", path: sample.path },
                    () => audition(sample),
                  );
                }}
                onKeyDown={(event) => {
                  if (event.key === "Enter" || event.key === " ") audition(sample);
                }}
              >
                <Waveform size={13} weight={ACTION_WEIGHT} />
                <span className="browser-name">{sample.name.replace(/\.wav$/i, "")}</span>
                <span className="browser-vendor">{sample.pack}</span>
                <span className="browser-kind">
                  {Math.max(1, Math.round(sample.bytes / 1024))} KB
                </span>
                <button
                  className="sample-add"
                  title="Put this sample on the timeline"
                  onPointerDown={(event) => event.stopPropagation()}
                  onClick={(event) => {
                    event.stopPropagation();
                    onSample(sample.path);
                  }}
                >
                  <Plus size={11} weight="bold" />
                </button>
              </div>
            ))}
          </div>
        )}

        <p className="browser-note">
          Every sample here is CC0: no attribution, no royalties. Provenance for each one is in
          samples/LICENCES.md.
        </p>
      </div>

      <div className="browser-preview">
        <span className="browser-title">Preview</span>
        {picked === null && (
          <p className="browser-note">Click a sample to hear it and see its shape.</p>
        )}
        {picked !== null && (
          <>
            <div className="preview-name">{picked.name.replace(/\.wav$/i, "")}</div>
            <canvas ref={canvasRef} className="preview-wave" />
            <div className="preview-meta">
              <span>{picked.pack}</span>
              {seconds !== null && <span>{seconds.toFixed(2)} s</span>}
              {rate !== null && <span>{rate} Hz</span>}
              {channels !== null && <span>{channels === 1 ? "mono" : "stereo"}</span>}
            </div>
            <div className="preview-buttons">
              <button
                className={`abtn${playing ? " on" : ""}`}
                onClick={() => (playing ? stopPreview() : play())}
                disabled={bufferRef.current === null}
                title="Play or stop the preview"
              >
                {playing ? <Stop size={11} weight="fill" /> : <Play size={11} weight="fill" />}
                {playing ? "Stop" : "Play"}
              </button>
              <button
                className="abtn"
                onClick={() => onSample(picked.path)}
                title="Put this sample on the timeline"
              >
                <Plus size={11} weight="bold" />
                Add to track
              </button>
            </div>
            {previewError && <p className="browser-note error">{previewError}</p>}
          </>
        )}
      </div>
    </div>
  );
}
