import { Magnet, Minus, Plus } from "@phosphor-icons/react";
import type { SnapMode, TrackKind } from "../lib/types";
import { STEP_WEIGHT, stateWeight } from "../lib/icons";

type Props = {
  pxPerBeat: number;
  setPxPerBeat: (n: number) => void;
  snap: SnapMode;
  grid: SnapMode;
  onToggleSnap: () => void;
  onCycleSnap: () => void;
  selectedClip: string | null;
  canSplit: boolean;
  onAddTrack: (kind: TrackKind) => void;
  onSplit: () => void;
  onDuplicate: () => void;
  onDeleteClip: () => void;
  onQuantize: () => void;
};

/**
 * The arrangement's control row. It sits above both the track column and the
 * lanes so the two stay aligned. The design's mockup has no toolbar; these
 * are the controls the app already had, restyled to its language.
 */
export default function Toolbar({
  pxPerBeat,
  setPxPerBeat,
  snap,
  grid,
  onToggleSnap,
  onCycleSnap,
  selectedClip,
  canSplit,
  onAddTrack,
  onSplit,
  onDuplicate,
  onDeleteClip,
  onQuantize,
}: Props) {
  return (
    <div className="arr-toolbar">
      <button className="abtn" onClick={() => onAddTrack("audio")} title="Add an audio track">
        <Plus size={11} weight={STEP_WEIGHT} />
        <span>AUDIO</span>
      </button>
      <button
        className="abtn"
        onClick={() => onAddTrack("instrument")}
        title="Add an instrument (MIDI) track"
      >
        <Plus size={11} weight={STEP_WEIGHT} />
        <span>MIDI</span>
      </button>
      <button
        className="abtn"
        onClick={() => onAddTrack("bus")}
        title="Add a bus: channels play into it and it feeds the master"
      >
        <Plus size={11} weight={STEP_WEIGHT} />
        <span>BUS</span>
      </button>
      <span className="grow" />
      <button
        className="abtn"
        onClick={onSplit}
        disabled={!canSplit}
        title="Split the selected clip at the playhead"
      >
        <span>SPLIT</span>
      </button>
      <button
        className="abtn"
        onClick={onDuplicate}
        disabled={!selectedClip}
        title="Duplicate the selected clip"
      >
        <span>DUPLICATE</span>
      </button>
      <button
        className="abtn"
        onClick={onDeleteClip}
        disabled={!selectedClip}
        title="Delete the selected clip"
      >
        <span>DELETE</span>
      </button>
      <button
        className="abtn"
        onClick={onQuantize}
        disabled={!selectedClip}
        title={`Quantize the selected clip onto the ${snap === "off" ? grid : snap} grid (Q)`}
      >
        <span>QUANTIZE</span>
      </button>
      <span className="grow" />
      <button
        className={`abtn magnet${snap !== "off" ? " on" : ""}`}
        onClick={onToggleSnap}
        title={
          snap === "off"
            ? "Magnet off: clips and notes move freely"
            : `Magnet on: snapping to the ${snap} grid`
        }
      >
        <Magnet size={12} weight={stateWeight(snap !== "off")} />
      </button>
      <button
        className={`abtn snapunit${snap === "off" ? " dim" : ""}`}
        onClick={onCycleSnap}
        title={`Snap grid: ${grid} - click to cycle bar / beat / half`}
      >
        <span className="mono">{grid}</span>
      </button>
      <button
        className="abtn"
        onClick={() => setPxPerBeat(Math.max(8, pxPerBeat / 1.3))}
        title="Zoom out"
      >
        <Minus size={11} weight={STEP_WEIGHT} />
      </button>
      <span className="zoom">{Math.round(pxPerBeat)} px/beat</span>
      <button
        className="abtn"
        onClick={() => setPxPerBeat(Math.min(400, pxPerBeat * 1.3))}
        title="Zoom in"
      >
        <Plus size={11} weight={STEP_WEIGHT} />
      </button>
    </div>
  );
}
