import { ArrowDown, ArrowUp, X } from "@phosphor-icons/react";
import type { Track, TrackKind } from "../lib/types";

type Props = {
  tracks: Track[];
  selectedTrack: string | null;
  onSelect: (id: string) => void;
  onRename: (id: string, name: string) => void;
  onColor: (id: string) => void;
  onMute: (id: string) => void;
  onSolo: (id: string) => void;
  onDelete: (id: string) => void;
  onMove: (id: string, direction: -1 | 1) => void;
  onAdd: (kind: TrackKind) => void;
};

export default function TrackHeaders({
  tracks,
  selectedTrack,
  onSelect,
  onRename,
  onColor,
  onMute,
  onSolo,
  onDelete,
  onMove,
  onAdd,
}: Props) {
  return (
    <aside className="tracks">
      <div className="tracks-head">
        <span className="section-label">Tracks</span>
        <span className="tracks-actions">
          <button className="btn ghost small" onClick={() => onAdd("audio")} title="Add an audio track">
            + Audio
          </button>
          <button className="btn ghost small" onClick={() => onAdd("instrument")} title="Add an instrument track">
            + MIDI
          </button>
        </span>
      </div>

      <div className="tracks-body">
        {tracks.length === 0 && (
          <>
            <p className="empty-note">No tracks yet.</p>
            <p className="empty-sub">Add an audio track to import a file onto the timeline.</p>
          </>
        )}

        {tracks.map((track, index) => (
          <div
            key={track.id}
            className={`track-row${selectedTrack === track.id ? " selected" : ""}`}
            style={{ height: track.height }}
            onPointerDown={() => onSelect(track.id)}
          >
            <div className="track-top">
              <button
                className="color-chip"
                style={{ background: track.color }}
                onClick={() => onColor(track.id)}
                title="Change track colour"
              />
              <input
                className="track-name"
                value={track.name}
                onChange={(event) => onRename(track.id, event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") event.currentTarget.blur();
                }}
                title="Rename track"
              />
            </div>

            <div className="track-bottom">
              <span className="track-kind">{track.kind === "audio" ? "audio" : "midi"}</span>
              <button
                className={`tiny${track.muted ? " on mute" : ""}`}
                onClick={() => onMute(track.id)}
                title="Mute"
              >
                M
              </button>
              <button
                className={`tiny${track.solo ? " on solo" : ""}`}
                onClick={() => onSolo(track.id)}
                title="Solo"
              >
                S
              </button>
              <span className="track-spacer" />
              <button
                className="tiny"
                onClick={() => onMove(track.id, -1)}
                disabled={index === 0}
                title="Move track up"
              >
                <ArrowUp size={12} weight="regular" />
              </button>
              <button
                className="tiny"
                onClick={() => onMove(track.id, 1)}
                disabled={index === tracks.length - 1}
                title="Move track down"
              >
                <ArrowDown size={12} weight="regular" />
              </button>
              <button className="tiny" onClick={() => onDelete(track.id)} title="Delete track">
                <X size={12} weight="regular" />
              </button>
            </div>
          </div>
        ))}
      </div>
    </aside>
  );
}
