import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowCounterClockwise,
  Play,
  Scissors,
  Stop,
  TextT,
  Waveform as WaveIcon,
} from "@phosphor-icons/react";
import { convertFileSrc } from "@tauri-apps/api/core";
import * as api from "../lib/api";
import * as edit from "../lib/audio-edit";
import type { AutoParam, Clip, ClipEnv, MediaAsset, PitchMode, Track } from "../lib/types";
import { FLAT_ENV } from "../lib/types";
import { ACTION_WEIGHT, stateWeight } from "../lib/icons";
import { Slider } from "./Controls";

type Props = {
  /** The sample clicked in the shelf: the editor is making a new clip. */
  sample: api.SampleEntry | null;
  /** The audio clip selected on the timeline: the editor is editing it. */
  clip: Clip | null;
  /** That clip's media, when the file is still there. */
  asset: MediaAsset | null;
  /** The channel a new clip would land on. */
  track: Track | null;
  /** Hand the rendered edit to the project. */
  onApply: (asset: MediaAsset, target: ApplyTarget) => void;
  /** Change a clip that is already on the timeline. */
  onUpdateClip: (clipId: string, patch: Partial<Clip>, coalesce?: boolean) => void;
  /** Show a track's automation lane on one parameter. */
  onShowLane: (trackId: string, param: AutoParam) => void;
  onClose: () => void;
  onNotice: (text: string | null) => void;
};

export type ApplyTarget = {
  /** Set when the edit replaces this clip's audio instead of making a new clip. */
  replaceClipId?: string;
  env: ClipEnv;
  pitch: number;
  pitchMode: PitchMode;
};

const BUCKETS = 420;
const MIN_SELECTION = 0.02;

/**
 * The clip editor: the picked sample as a waveform with a region you can drag,
 * the destructive tools that rewrite it, the envelope the clip plays with, and
 * its pitch. Trimming and cutting change the audio held here; fades, gain and
 * normalise are drawn in and applied when the edit is written. Applying writes
 * a new file into the project and puts that version on the track, so the file
 * in the sample pack is never touched.
 */
export default function ClipEditor({
  sample,
  clip,
  asset,
  track,
  onApply,
  onUpdateClip,
  onShowLane,
  onClose,
  onNotice,
}: Props) {
  const [original, setOriginal] = useState<edit.Audio | null>(null);
  const [working, setWorking] = useState<edit.Audio | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const [sel, setSel] = useState<{ from: number; to: number }>({ from: 0, to: 0 });
  const [gainDb, setGainDb] = useState(0);
  const [normaliseOn, setNormaliseOn] = useState(false);
  const [fadeInMs, setFadeInMs] = useState(0);
  const [fadeOutMs, setFadeOutMs] = useState(0);
  const [env, setEnv] = useState<ClipEnv>(FLAT_ENV);
  const [pitch, setPitch] = useState(0);
  const [pitchMode, setPitchMode] = useState<PitchMode>("keep");
  const [playing, setPlaying] = useState(false);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const ctxRef = useRef<AudioContext | null>(null);
  const sourceRef = useRef<AudioBufferSourceNode | null>(null);
  const dragRef = useRef<{ edge: "from" | "to" | "new"; anchor: number } | null>(null);

  const sourcePath = sample ? sample.path : asset && clip ? asset.path : null;
  const sourceName = sample
    ? sample.name.replace(/\.(wav|mp3|m4a|aac|ogg|oga|opus|flac|aif|aiff)$/i, "")
    : clip
      ? clip.name
      : "clip";
  const editingClip = sample === null && clip !== null && asset !== null;

  const context = () => {
    if (ctxRef.current === null) ctxRef.current = new AudioContext();
    return ctxRef.current;
  };

  const stop = useCallback(() => {
    if (sourceRef.current !== null) {
      try {
        sourceRef.current.stop();
      } catch {
        // already stopped
      }
      sourceRef.current = null;
    }
    setPlaying(false);
  }, []);

  // -- load the audio -----------------------------------------------------
  useEffect(() => {
    if (sourcePath === null) {
      setOriginal(null);
      setWorking(null);
      return;
    }
    let alive = true;
    setLoading(true);
    setError(null);
    stop();
    fetch(convertFileSrc(sourcePath))
      .then((response) => response.arrayBuffer())
      .then((data) => context().decodeAudioData(data))
      .then((buffer) => {
        if (!alive) return;
        const audio = edit.fromBuffer(buffer);
        setOriginal(audio);
        setWorking(audio);
        setSel({ from: 0, to: edit.durationOf(audio) });
      })
      .catch((reason) => alive && setError(String(reason)))
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [sourcePath, stop]);

  // The envelope and pitch follow whichever clip is selected, so the panel
  // shows the clip's own values rather than the last thing edited.
  useEffect(() => {
    setEnv(clip?.env ?? FLAT_ENV);
    setPitch(clip?.pitch ?? 0);
    setPitchMode(clip?.pitch_mode ?? "keep");
    setGainDb(0);
    setNormaliseOn(false);
    setFadeInMs(0);
    setFadeOutMs(0);
  }, [clip?.id, clip?.env, clip?.pitch, clip?.pitch_mode]);

  useEffect(() => () => stop(), [stop]);

  const duration = working ? edit.durationOf(working) : 0;
  const peaks = useMemo(() => (working ? edit.peaksOf(working, BUCKETS) : []), [working]);
  const selectionLength = Math.max(0, sel.to - sel.from);
  const wholeSelected = Math.abs(sel.from) < 0.001 && Math.abs(sel.to - duration) < 0.02;

  // -- draw ---------------------------------------------------------------
  useEffect(() => {
    const canvas = canvasRef.current;
    if (canvas === null) return;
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
    if (peaks.length === 0) return;
    const bar = width / peaks.length;
    const fromX = duration > 0 ? (sel.from / duration) * width : 0;
    const toX = duration > 0 ? (sel.to / duration) * width : width;
    peaks.forEach((peak, index) => {
      const x = index * bar;
      const inside = x >= fromX - bar && x <= toX;
      const h = Math.max(1, peak * (height - 8));
      ctx.fillStyle = inside ? "#c8c2b6" : "#4a4741";
      ctx.fillRect(x, mid - h / 2, Math.max(1, bar - 0.6), h);
    });
    ctx.fillStyle = "rgba(217, 56, 47, 0.45)";
    ctx.fillRect(0, mid, width, 1);
    // the region: two handles and a dim wash outside it
    ctx.fillStyle = "rgba(20, 19, 18, 0.55)";
    ctx.fillRect(0, 0, Math.max(0, fromX), height);
    ctx.fillRect(toX, 0, Math.max(0, width - toX), height);
    ctx.fillStyle = "#d9382f";
    ctx.fillRect(Math.max(0, fromX - 1), 0, 2, height);
    ctx.fillRect(Math.min(width - 2, toX - 1), 0, 2, height);
    // the fades, drawn where they will be applied
    ctx.strokeStyle = "rgba(232, 225, 212, 0.75)";
    ctx.lineWidth = 1;
    const inPx = duration > 0 ? (fadeInMs / 1000 / duration) * width : 0;
    if (inPx > 1) {
      ctx.beginPath();
      ctx.moveTo(fromX, height - 2);
      ctx.lineTo(fromX + inPx, 2);
      ctx.stroke();
    }
    const outPx = duration > 0 ? (fadeOutMs / 1000 / duration) * width : 0;
    if (outPx > 1) {
      ctx.beginPath();
      ctx.moveTo(toX - outPx, 2);
      ctx.lineTo(toX, height - 2);
      ctx.stroke();
    }
  }, [peaks, sel, duration, fadeInMs, fadeOutMs]);

  // -- region dragging ----------------------------------------------------
  const timeAt = (clientX: number) => {
    const canvas = canvasRef.current;
    if (canvas === null || duration <= 0) return 0;
    const rect = canvas.getBoundingClientRect();
    const ratio = (clientX - rect.left) / Math.max(1, rect.width);
    return Math.max(0, Math.min(duration, ratio * duration));
  };

  const beginRegion = (event: React.PointerEvent<HTMLCanvasElement>) => {
    if (event.button !== 0 || duration <= 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    const canvas = event.currentTarget;
    const rect = canvas.getBoundingClientRect();
    const at = timeAt(event.clientX);
    const near = Math.max(0.012, duration * 0.02);
    if (Math.abs(at - sel.from) < near && Math.abs(at - sel.from) <= Math.abs(at - sel.to)) {
      dragRef.current = { edge: "from", anchor: sel.to };
    } else if (Math.abs(at - sel.to) < near) {
      dragRef.current = { edge: "to", anchor: sel.from };
    } else {
      dragRef.current = { edge: "new", anchor: at };
      setSel({ from: at, to: at });
    }
    void rect;
  };

  const moveRegion = (event: React.PointerEvent<HTMLCanvasElement>) => {
    const drag = dragRef.current;
    if (drag === null) return;
    const at = timeAt(event.clientX);
    if (drag.edge === "new") {
      setSel({
        from: Math.min(drag.anchor, at),
        to: Math.max(drag.anchor, at),
      });
    } else if (drag.edge === "from") {
      setSel({ from: Math.min(at, drag.anchor - MIN_SELECTION), to: drag.anchor });
    } else {
      setSel({ from: drag.anchor, to: Math.max(at, drag.anchor + MIN_SELECTION) });
    }
  };

  const endRegion = () => {
    dragRef.current = null;
  };

  // -- destructive edits --------------------------------------------------
  const trimToRegion = () => {
    if (working === null || selectionLength < MIN_SELECTION) return;
    const next = edit.trim(working, sel.from, sel.to);
    setWorking(next);
    setSel({ from: 0, to: edit.durationOf(next) });
  };

  const cutRegion = () => {
    if (working === null || selectionLength < MIN_SELECTION) return;
    if (wholeSelected) return;
    const next = edit.cut(working, sel.from, sel.to);
    setWorking(next);
    setSel({ from: 0, to: edit.durationOf(next) });
  };

  const reset = () => {
    if (original === null) return;
    setWorking(original);
    setSel({ from: 0, to: edit.durationOf(original) });
    setGainDb(0);
    setNormaliseOn(false);
    setFadeInMs(0);
    setFadeOutMs(0);
    onNotice(null);
  };

  // -- hear it ------------------------------------------------------------
  const play = () => {
    if (working === null) return;
    const ctx = context();
    void ctx.resume();
    stop();
    const rendered = edit.render(working, {
      gainDb,
      normalise: normaliseOn,
      fadeInMs,
      fadeOutMs,
    }).audio;
    const buffer = edit.toBuffer(ctx, rendered);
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

  // -- envelope and pitch, on the clip itself ------------------------------
  const changeEnv = (patch: Partial<ClipEnv>) => {
    const next = { ...env, ...patch };
    setEnv(next);
    if (editingClip && clip) onUpdateClip(clip.id, { env: next }, true);
  };

  const changePitch = (semitones: number, mode: PitchMode = pitchMode) => {
    setPitch(semitones);
    setPitchMode(mode);
    if (editingClip && clip) {
      onUpdateClip(clip.id, { pitch: semitones, pitch_mode: mode }, true);
    }
  };

  // -- write it -----------------------------------------------------------
  const apply = async () => {
    if (working === null) return;
    setBusy(true);
    setError(null);
    try {
      const rendered = edit.render(working, {
        gainDb,
        normalise: normaliseOn,
        fadeInMs,
        fadeOutMs,
      }).audio;
      const wav = edit.encodeWav(rendered);
      const name = `${sourceName} edit`;
      const saved = await api.saveEditedAudio(name, edit.toBase64(wav));
      onApply(saved, {
        replaceClipId: editingClip && clip ? clip.id : undefined,
        env,
        pitch,
        pitchMode,
      });
      onNotice(`applied ${name}: ${edit.durationOf(rendered).toFixed(2)} s`);
    } catch (reason) {
      setError(String(reason));
    } finally {
      setBusy(false);
    }
  };

  const laneTrack = editingClip && clip ? clip.track_id : track?.id ?? null;
  const laneName = editingClip && clip ? "this clip's track" : track?.name ?? null;

  if (sourcePath === null) {
    return (
      <div className="clip-editor">
        <span className="browser-title">Clip editor</span>
        <p className="browser-note">
          Click a sample to load it here, or select a clip on the timeline to edit it.
        </p>
      </div>
    );
  }

  return (
    <div className="clip-editor">
      <div className="ce-head">
        <span className="browser-title">Clip editor</span>
        <span className="ce-target">
          {editingClip ? "on the timeline" : "new clip"}
          {laneName ? ` · ${laneName}` : ""}
        </span>
        <button className="abtn ce-close" onClick={onClose} title="Back to the sample list">
          ×
        </button>
      </div>

      <div className="ce-name">
        {sourceName}
        {loading && <span className="ce-dim"> reading…</span>}
      </div>

      <canvas
        ref={canvasRef}
        className="ce-wave"
        onPointerDown={beginRegion}
        onPointerMove={moveRegion}
        onPointerUp={endRegion}
        onPointerCancel={endRegion}
        title="Drag the two red edges to choose a region"
      />

      <div className="ce-meta">
        <span>{duration.toFixed(2)} s</span>
        <span>{working?.sampleRate ?? 0} Hz</span>
        <span>{working && working.channels.length > 1 ? "stereo" : "mono"}</span>
        <span className="ce-sel">
          {sel.from.toFixed(2)} → {sel.to.toFixed(2)} s ({selectionLength.toFixed(2)} s)
        </span>
      </div>

      <div className="ce-row">
        <button className={`abtn${playing ? " on" : ""}`} onClick={() => (playing ? stop() : play())} title="Hear the edit as it will be written">
          {playing ? <Stop size={11} weight={stateWeight(true)} /> : <Play size={11} weight={ACTION_WEIGHT} />}
          {playing ? "Stop" : "Play"}
        </button>
        <button
          className="abtn"
          onClick={() => setSel({ from: 0, to: duration })}
          title="Select the whole sample"
        >
          <TextT size={11} weight={ACTION_WEIGHT} />
          All
        </button>
        <button className="abtn" onClick={reset} title="Throw away every edit and start from the file again">
          <ArrowCounterClockwise size={11} weight={ACTION_WEIGHT} />
          Reset
        </button>
        <button
          className="abtn"
          onClick={trimToRegion}
          disabled={selectionLength < MIN_SELECTION || wholeSelected}
          title="Keep only the chosen region"
        >
          <Scissors size={11} weight={ACTION_WEIGHT} />
          Trim
        </button>
        <button
          className="abtn"
          onClick={cutRegion}
          disabled={selectionLength < MIN_SELECTION || wholeSelected}
          title="Take the chosen region out and close the gap"
        >
          <Scissors size={11} weight={ACTION_WEIGHT} />
          Cut
        </button>
      </div>

      <div className="ce-section">
        <span className="ce-label">Level</span>
        <div className="ce-knob">
          <span>Gain</span>
          <Slider
            value={(gainDb + 24) / 48}
            onChange={(next) => setGainDb(Math.round((next * 48 - 24) * 10) / 10)}
            centre
            title="Gain applied when the edit is written"
          />
          <b>{edit.formatDb(gainDb)}</b>
        </div>
        <div className="ce-knob">
          <span>Fade in</span>
          <Slider
            value={Math.min(1, fadeInMs / 2000)}
            onChange={(next) => setFadeInMs(Math.round(next * 2000))}
            title="Fade in at the start of the edit"
          />
          <b>{edit.formatMs(fadeInMs)}</b>
        </div>
        <div className="ce-knob">
          <span>Fade out</span>
          <Slider
            value={Math.min(1, fadeOutMs / 2000)}
            onChange={(next) => setFadeOutMs(Math.round(next * 2000))}
            title="Fade out at the end of the edit"
          />
          <b>{edit.formatMs(fadeOutMs)}</b>
        </div>
        <button
          className={`abtn ce-toggle${normaliseOn ? " on" : ""}`}
          onClick={() => setNormaliseOn(!normaliseOn)}
          title="Scale the whole edit so its loudest moment sits at -0.3 dB"
        >
          <WaveIcon size={11} weight={stateWeight(normaliseOn)} />
          Normalise
        </button>
      </div>

      <div className="ce-section">
        <span className="ce-label">
          Envelope
          {editingClip ? "" : " (goes on the new clip)"}
        </span>
        <div className="ce-grid">
          <label className="ce-knob">
            <span>Attack</span>
            <Slider
              value={Math.min(1, env.attack_ms / 2000)}
              onChange={(next) => changeEnv({ attack_ms: Math.round(next * 2000) })}
              title="How long the clip takes to reach full level"
            />
            <b>{edit.formatMs(env.attack_ms)}</b>
          </label>
          <label className="ce-knob">
            <span>Decay</span>
            <Slider
              value={Math.min(1, env.decay_ms / 2000)}
              onChange={(next) => changeEnv({ decay_ms: Math.round(next * 2000) })}
              title="How long it takes to fall to the sustain level"
            />
            <b>{edit.formatMs(env.decay_ms)}</b>
          </label>
          <label className="ce-knob">
            <span>Sustain</span>
            <Slider
              value={env.sustain}
              onChange={(next) => changeEnv({ sustain: Math.round(next * 100) / 100 })}
              title="The level held after the decay"
            />
            <b>{Math.round(env.sustain * 100)}%</b>
          </label>
          <label className="ce-knob">
            <span>Release</span>
            <Slider
              value={Math.min(1, env.release_ms / 2000)}
              onChange={(next) => changeEnv({ release_ms: Math.round(next * 2000) })}
              title="How long the clip takes to fall away at its end"
            />
            <b>{edit.formatMs(env.release_ms)}</b>
          </label>
        </div>
        <div className="ce-row ce-lanes">
          <span className="ce-dim">Lanes</span>
          <button
            className="abtn"
            disabled={laneTrack === null}
            onClick={() => laneTrack && onShowLane(laneTrack, "attack")}
            title="Automate the attack time on this track's lane"
          >
            Attack
          </button>
          <button
            className="abtn"
            disabled={laneTrack === null}
            onClick={() => laneTrack && onShowLane(laneTrack, "release")}
            title="Automate the release time on this track's lane"
          >
            Release
          </button>
        </div>
      </div>

      <div className="ce-section">
        <span className="ce-label">Pitch</span>
        <div className="ce-knob">
          <span>Shift</span>
          <Slider
            value={(pitch + 24) / 48}
            onChange={(next) => changePitch(Math.round(next * 48 - 24))}
            centre
            title="Pitch shift in semitones"
          />
          <b>
            {pitch > 0 ? "+" : ""}
            {pitch} st
          </b>
        </div>
        <div className="ce-row">
          <button
            className={`abtn ce-toggle${pitchMode === "keep" ? " on" : ""}`}
            onClick={() => changePitch(pitch, "keep")}
            title="Time-stretch so the clip keeps its length while the pitch moves"
          >
            Keep length
          </button>
          <button
            className={`abtn ce-toggle${pitchMode === "length" ? " on" : ""}`}
            onClick={() => changePitch(pitch, "length")}
            title="Let the clip get shorter as it goes up, the way a tape does"
          >
            Change length
          </button>
        </div>
      </div>

      <div className="ce-apply">
        <button
          className="abtn on ce-apply-btn"
          onClick={apply}
          disabled={busy || working === null}
          title="Write the edit into the project and put it on the track"
        >
          {busy ? "Writing…" : editingClip ? "Apply to this clip" : "Apply to a new clip"}
        </button>
      </div>

      {error && <p className="browser-note error">{error}</p>}
    </div>
  );
}
