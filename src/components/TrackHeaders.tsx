import { ArrowDown, ArrowUp, MusicNotes, Waveform, X } from "@phosphor-icons/react";
import type { Track, TrackKind } from "../lib/types";
import { trackColor } from "../lib/colors";
import { ACTION_WEIGHT } from "../lib/icons";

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
  onMute,
  onSolo,
  onDelete,
  onMove,
}: Props) {
  return (
    <aside className="tracks">
      <div className="thr">
        <span>Tracks</span>
        <span>{String(tracks.length).padStart(2, "0")}</span>
      </div>

      <div className="tracks-list">
        {tracks.map((track, index) => (
          <div
            key={track.id}
            className={`trow${selectedTrack === track.id ? " sel" : ""}`}
            onPointerDown={() => onSelect(track.id)}
          >
            <i className="spine" style={{ background: trackColor(index) }} />
            <span className="idx num">{String(index + 1).padStart(2, "0")}</span>
            <input
              className="tname"
              size={1}
              value={track.name}
              onChange={(event) => onRename(track.id, event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") event.currentTarget.blur();
              }}
              title="Rename track"
            />
            <span
              className="tic"
              title={track.kind === "audio" ? "Audio track" : "Instrument track"}
            >
              {track.kind === "audio" ? (
                <Waveform size={13} weight={ACTION_WEIGHT} />
              ) : (
                <MusicNotes size={13} weight={ACTION_WEIGHT} />
              )}
            </span>
            <span className="ms">
              <button
                className={`m${track.muted ? " on" : ""}`}
                onClick={(event) => {
                  event.stopPropagation();
                  onMute(track.id);
                }}
                title="Mute"
              >
                M
              </button>
              <button
                className={`s${track.solo ? " on" : ""}`}
                onClick={(event) => {
                  event.stopPropagation();
                  onSolo(track.id);
                }}
                title="Solo"
              >
                S
              </button>
            </span>
            <span className="tools">
              <button
                className="tiny"
                onClick={(event) => {
                  event.stopPropagation();
                  onMove(track.id, -1);
                }}
                disabled={index === 0}
                title="Move track up"
              >
                <ArrowUp size={11} weight={ACTION_WEIGHT} />
              </button>
              <button
                className="tiny"
                onClick={(event) => {
                  event.stopPropagation();
                  onMove(track.id, 1);
                }}
                disabled={index === tracks.length - 1}
                title="Move track down"
              >
                <ArrowDown size={11} weight={ACTION_WEIGHT} />
              </button>
              <button
                className="tiny"
                onClick={(event) => {
                  event.stopPropagation();
                  onDelete(track.id);
                }}
                title="Delete track"
              >
                <X size={11} weight={ACTION_WEIGHT} />
              </button>
            </span>
          </div>
        ))}
      </div>
    </aside>
  );
}
