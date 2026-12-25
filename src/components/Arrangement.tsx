import type { TransportState } from "../lib/api";

type Props = {
  transport: TransportState | null;
  bars: number;
};

export default function Arrangement({ transport, bars }: Props) {
  const beats = transport?.beats ?? 0;
  const totalBeats = bars * 4;
  const playheadPercent = Math.max(0, Math.min(100, (beats / totalBeats) * 100));

  return (
    <section className="arrangement">
      <div className="ruler">
        {Array.from({ length: bars }, (_, i) => (
          <div className="ruler-bar" key={i}>
            <span className="ruler-number mono">{i + 1}</span>
          </div>
        ))}
        <div className="playhead-marker" style={{ left: `${playheadPercent}%` }} />
      </div>

      <div className="grid">
        <div className="grid-beats">
          {Array.from({ length: bars * 4 }, (_, i) => (
            <div className={`beat-line${i % 4 === 0 ? " bar" : ""}`} key={i} />
          ))}
        </div>
        <div className="grid-lanes">
          {Array.from({ length: 4 }, (_, i) => (
            <div className="lane" key={i} />
          ))}
        </div>
        <div className="playhead" style={{ left: `${playheadPercent}%` }}>
          <div className="playhead-line" />
        </div>
        <div className="arrangement-empty">
          <p className="empty-note">Arrangement is empty.</p>
          <p className="empty-sub">Clips, regions and the timeline tools come with the clip engine.</p>
        </div>
      </div>
    </section>
  );
}
