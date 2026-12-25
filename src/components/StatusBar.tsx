import type { EngineStatus } from "../lib/api";

type Props = {
  status: EngineStatus | null;
  error: string | null;
  notice: string | null;
  testTone: boolean;
  onToggleTestTone: () => void;
};

export default function StatusBar({ status, error, notice, testTone, onToggleTestTone }: Props) {
  const engine = status
    ? status.error
      ? `${status.device} · ${status.error}`
      : `${status.device} · ${(status.sample_rate / 1000).toFixed(1)} kHz · ${
          status.period_frames
        } frames/period · ${status.paced_by}`
    : "engine starting…";

  return (
    <footer className="statusbar">
      <span className={`status-dot${error ? " bad" : ""}`} />
      <span className="status-engine mono">{error ? `engine error: ${error}` : engine}</span>

      {notice && <span className="status-notice">{notice}</span>}

      <span className="spacer" />

      <button
        className={`btn ghost small${testTone ? " on" : ""}`}
        onClick={onToggleTestTone}
        title="Diagnostic: render a 440 Hz tone at -18 dBFS while the transport plays, so the master meter has real signal to show"
      >
        test tone
      </button>
      <span className="badge">
        {status?.error
          ? "ALSA · no device"
          : status?.headless
            ? "ALSA · null sink"
            : `ALSA · ${status?.device ?? "default"}`}
      </span>
      <span className="badge subtle">{status?.host ?? "—"}</span>
    </footer>
  );
}
