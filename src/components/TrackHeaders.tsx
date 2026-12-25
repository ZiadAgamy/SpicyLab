import { ArrowDown, ArrowUp, MusicNotes, Record, Waveform, X } from "@phosphor-icons/react";
import type { Track, TrackKind } from "../lib/types";
import { trackColor } from "../lib/colors";
import { ACTION_WEIGHT, stateWeight } from "../lib/icons";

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
  armed: string | null;
  onArm: (id: string) => void;
  onAdd: (kind: TrackKind) => void;
  onTrackMenu: (trackId: string, x: number, y: number) => void;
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
  armed,
  onArm,
  onTrackMenu,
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
            onContextMenu={(event) => {
              event.preventDefault();
              onSelect(track.id);
              onTrackMenu(track.id, event.clientX, event.clientY);
            }}
          >
            <i className="spine" style={{ background: track.color || trackColor(index) }} />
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
            <button
              className={`arm${armed === track.id ? " on" : ""}`}
              onClick={(event) => {
                event.stopPropagation();
                onArm(track.id);
              }}
              disabled={track.kind !== "audio"}
              title={
                track.kind !== "audio"
                  ? "Only audio tracks record: MIDI recording arrives with the piano roll"
                  : armed === track.id
                    ? "Armed for recording"
                    : "Arm this track for recording"
              }
              aria-label="Arm for recording"
            >
              <Record size={11} weight={stateWeight(armed === track.id)} />
            </button>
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
