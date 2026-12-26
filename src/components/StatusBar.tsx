import type { EngineStatus } from "../lib/api";
import { APP_VERSION } from "../lib/version";

type Props = {
  status: EngineStatus | null;
  error: string | null;
  notice: string | null;
  /** What the control under the pointer does, shown while it is hovered. */
  hint: string | null;
  testTone: boolean;
  onToggleTestTone: () => void;
  metronome: boolean;
  onToggleMetronome: () => void;
};

export default function StatusBar({
  status,
  error,
  notice,
  hint,
  testTone,
  onToggleTestTone,
  metronome,
  onToggleMetronome,
}: Props) {
  const device = status
    ? status.error
      ? "no device"
      : status.headless
        ? `${status.device} (null sink)`
        : status.device
    : "starting";

  const rate = status
    ? `${(status.sample_rate / 1000).toFixed(1)} kHz · ${status.period_frames} frames/period`
    : "waiting for the engine";

  return (
    <footer className="statusbar">
      <span className={`status-dot${error || status?.error ? " bad" : ""}`} />
      <div className="dev" title={error ? `engine error: ${error}` : undefined}>
        <span className="chip">ALSA</span>
        <span className="dev-name">{device}</span>
      </div>
      <span className="rate" title={status ? `paced by ${status.paced_by}` : undefined}>
        {rate}
      </span>

      {hint ? (
        <span className="status-hint">{hint}</span>
      ) : (
        notice && <span className="status-notice">{notice}</span>
      )}

      <span className="spacer" />

      <div className="right">
        <button
          className={`abtn${metronome ? " on" : ""}`}
          onClick={onToggleMetronome}
          title="Metronome: a click on every beat, accented on the downbeat"
        >
          METRONOME
        </button>
        <button
          className={`abtn${testTone ? " on" : ""}`}
          onClick={onToggleTestTone}
          title="Diagnostic: render a 440 Hz tone at -18 dBFS while the transport plays, so the master meter has real signal to show"
        >
          TEST TONE
        </button>
        <span className="ver">v{APP_VERSION}</span>
      </div>
    </footer>
  );
}
