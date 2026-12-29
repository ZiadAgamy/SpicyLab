import { useEffect, useRef, useState } from "react";
import type { PointerEvent as ReactPointerEvent } from "react";
import { ArrowDown, ArrowUp, MusicNotes, Record, Waveform, X } from "@phosphor-icons/react";
import type { Track, TrackKind } from "../lib/types";
import { trackColor } from "../lib/colors";
import { ACTION_WEIGHT, stateWeight } from "../lib/icons";
import { onVerticalScroll, publishVerticalScroll } from "../lib/verticalScroll";

type Props = {
  tracks: Track[];
  selectedTrack: string | null;
  onSelect: (id: string) => void;
  onRename: (id: string, name: string) => void;
  onColor: (id: string, x: number, y: number) => void;
  onMute: (id: string) => void;
  onSolo: (id: string) => void;
  onDelete: (id: string) => void;
  onMove: (id: string, direction: -1 | 1) => void;
  onReorder: (from: number, to: number) => void;
  armed: string | null;
  onArm: (id: string) => void;
  /** Show or hide this track's automation lane. */
  onAutomation: (id: string) => void;
  /** Open this track's effects. */
  onFx: (id: string) => void;
  /** Freeze this channel, or unfreeze it. */
  onFreeze: (id: string) => void;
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
  onReorder,
  armed,
  onArm,
  onAutomation,
  onFx,
  onFreeze,
  onTrackMenu,
}: Props) {
  const listRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<{ from: number; to: number; startY: number; active: boolean } | null>(null);
  const [dragFrom, setDragFrom] = useState<number | null>(null);
  const [dragLine, setDragLine] = useState<number | null>(null);

  // The column scrolls with the lane stack, so the two never drift apart and
  // the tracks past the window height stay reachable.
  useEffect(() => {
    const el = listRef.current;
    if (!el) return;
    const apply = (top: number) => {
      if (Math.abs(el.scrollTop - top) > 0.5) el.scrollTop = top;
    };
    const onScroll = () => publishVerticalScroll(el.scrollTop);
    el.addEventListener("scroll", onScroll, { passive: true });
    const stop = onVerticalScroll(apply);
    return () => {
      el.removeEventListener("scroll", onScroll);
      stop();
    };
  }, []);

  useEffect(() => {
    const rows = () =>
      listRef.current
        ? Array.from(listRef.current.querySelectorAll<HTMLElement>(".trow"))
        : [];

    const onPointerMove = (event: PointerEvent) => {
      const drag = dragRef.current;
      if (!drag) return;
      if (!drag.active) {
        if (Math.abs(event.clientY - drag.startY) < 4) return;
        drag.active = true;
        const focused = document.activeElement as HTMLElement | null;
        if (focused && focused.classList.contains("tname")) focused.blur();
        document.body.classList.add("track-dragging");
        setDragFrom(drag.from);
      }
      const list = rows();
      const host = listRef.current?.getBoundingClientRect();
      let to = list.length;
      let lineY = 0;
      for (let index = 0; index < list.length; index += 1) {
        const rect = list[index].getBoundingClientRect();
        if (event.clientY < rect.top + rect.height / 2) {
          to = index;
          lineY = rect.top;
          break;
        }
        lineY = rect.bottom;
      }
      drag.to = to;
      const offset = host ? lineY - host.top + (listRef.current?.scrollTop ?? 0) : lineY;
      setDragLine(Math.max(0, Math.round(offset)));
    };

    const finish = () => {
      const drag = dragRef.current;
      dragRef.current = null;
      document.body.classList.remove("track-dragging");
      setDragFrom(null);
      setDragLine(null);
      if (!drag || !drag.active) return;
      let to = drag.to;
      if (to > drag.from) to -= 1;
      if (to !== drag.from) onReorder(drag.from, to);
    };

    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", finish);
    window.addEventListener("pointercancel", finish);
    return () => {
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", finish);
      window.removeEventListener("pointercancel", finish);
    };
  }, [onReorder]);

  const beginDrag = (event: ReactPointerEvent<HTMLDivElement>, index: number) => {
    if (event.button !== 0) return;
    const target = event.target as HTMLElement;
    if (target.closest("button, .ms, .arm, .tools")) return;
    dragRef.current = { from: index, to: index, startY: event.clientY, active: false };
  };

  return (
    <aside className="tracks">
      <div className="thr">
        <span>Tracks</span>
        <span>{String(tracks.length).padStart(2, "0")}</span>
      </div>

      <div className="tempo-spacer">Tempo</div>

      <div className="tracks-list" ref={listRef}>
        {tracks.map((track, index) => (
          <div
            key={track.id}
            data-track-id={track.id}
            className={`trow${selectedTrack === track.id ? " sel" : ""}${
              dragFrom === index ? " dragging" : ""
            }`}
            onPointerDown={(event) => {
              onSelect(track.id);
              beginDrag(event, index);
            }}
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
              title="Rename track - drag the row to reorder"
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
              <button
                className={`a${track.show_automation ? " on" : ""}`}
                onClick={(event) => {
                  event.stopPropagation();
                  onAutomation(track.id);
                }}
                title={
                  track.show_automation
                    ? "Hide this track's automation lane"
                    : "Show this track's automation lane"
                }
                aria-label="Automation lane"
              >
                AUTO
              </button>
              <button
                className={`fr${track.frozen ? " on" : ""}`}
                onClick={(event) => {
                  event.stopPropagation();
                  onFreeze(track.id);
                }}
                title={
                  track.frozen
                    ? "Frozen: this channel plays a render of itself. Press to put the clips back"
                    : "Freeze this channel: render it and play the render"
                }
                aria-label="Freeze"
              >
                FRZ
              </button>
              <button
                className={`fx${track.fx.length > 0 ? " on" : ""}`}
                onClick={(event) => {
                  event.stopPropagation();
                  onFx(track.id);
                }}
                title={
                  track.fx.length > 0
                    ? `${track.fx.length} effect${track.fx.length === 1 ? "" : "s"} on this track`
                    : "No effects yet - drag one here from the browser"
                }
                aria-label="Effects"
              >
                FX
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
        {dragLine !== null && <div className="drop-line" style={{ top: dragLine }} />}
      </div>
    </aside>
  );
}
