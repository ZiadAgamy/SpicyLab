import { useEffect, useRef, useState } from "react";
import AppMenu, { type MenuGroup } from "./AppMenu";
import { MenuTabs } from "./MenuBar";
import type { MenuBarStyle } from "./MenuBar";
import {
  Export,
  ArrowUUpLeft,
  ArrowUUpRight,
  FloppyDisk,
  Pause,
  Play,
  Record,
  SkipBack,
  SkipForward,
  Stop,
  Repeat,
  UploadSimple,
} from "@phosphor-icons/react";
import pepper from "../assets/pepper.png";
import type { TransportState } from "../lib/api";
import { formatDb, formatPosition } from "../lib/api";
import { stateWeight } from "../lib/icons";

type Props = {
  projectName: string;
  saveState: string;
  transport: TransportState | null;
  meterDb: number;
  onPlay: () => void;
  onStop: () => void;
  loopOn: boolean;
  onLoop: () => void;
  onPrev: () => void;
  onNext: () => void;
  onUndo: () => void;
  onRedo: () => void;
  canUndo: boolean;
  canRedo: boolean;
  onTempo: (bpm: number) => void;
  /** The project meter: beats per bar and the note value that gets one beat. */
  timeSig: [number, number];
  onMeter: () => void;
  onTapTempo: () => void;
  tapping: boolean;
  onImport: () => void;
  onExport: () => void;
  onSave: () => void;
  onRecord: () => void;
  recording: boolean;
  /** Beats left in a count-in, 0 when none is running. */
  countingIn: number;
  /** Bars of count-in the record button uses: 0, 1 or 2. */
  countIn: number;
  onCountIn: (bars: number) => void;
  canRecord: boolean;
  recordHint: string;
  menu: MenuGroup[];
  /** Which of the three menu-bar shapes is in use. */
  menuStyle: MenuBarStyle;
  busy: boolean;
};

const LED_COUNT = 8;

/** dBFS to a 0..1 position on the LED row. -60 dB is empty, 0 dB is full. */
function levelFraction(db: number): number {
  if (!Number.isFinite(db)) return 0;
  return Math.max(0, Math.min(1, (db + 60) / 60));
}

function MasterLeds({ db }: { db: number }) {
  const lit = Math.round(levelFraction(db) * LED_COUNT);
  return (
    <div className="leds">
      {Array.from({ length: LED_COUNT }, (_, index) => {
        const zone = index >= LED_COUNT - 2 ? " r" : index >= LED_COUNT - 4 ? " a" : "";
        return <i key={index} className={`${index < lit ? "on" : ""}${index < lit ? zone : ""}`} />;
      })}
    </div>
  );
}

export default function TopBar({
  projectName,
  saveState,
  transport,
  meterDb,
  onPlay,
  onStop,
  loopOn,
  onLoop,
  onPrev,
  onNext,
  onUndo,
  onRedo,
  canUndo,
  canRedo,
  onTempo,
  timeSig,
  onMeter,
  onTapTempo,
  tapping,
  onImport,
  onExport,
  onSave,
  onRecord,
  recording,
  countingIn,
  countIn,
  onCountIn,
  canRecord,
  recordHint,
  menu,
  menuStyle,
  busy,
}: Props) {
  const [tempoText, setTempoText] = useState("120.0");
  const editing = useRef(false);

  useEffect(() => {
    if (!editing.current) setTempoText((transport?.tempo ?? 120).toFixed(1));
  }, [transport?.tempo]);

  const commitTempo = () => {
    editing.current = false;
    const parsed = Number.parseFloat(tempoText);
    if (!Number.isFinite(parsed)) {
      setTempoText((transport?.tempo ?? 120).toFixed(1));
      return;
    }
    const clamped = Math.min(300, Math.max(20, parsed));
    setTempoText(clamped.toFixed(1));
    onTempo(clamped);
  };

  const playing = transport?.playing ?? false;
  const position = formatPosition(transport);
  const head = position.slice(0, position.lastIndexOf("."));
  const tick = position.slice(position.lastIndexOf("."));

  return (
    <header className={`top${menuStyle === "bar" ? " tabs" : ""}`}>
      <div className="brand">
        <img src={pepper} alt="" />
        <div>
          <div className="bt">SPICYLAB</div>
        </div>
      </div>

      <div className="vr" />

      {menuStyle === "bar" && <MenuTabs groups={menu} />}

      <div className="counter">
        <span className="lb">BAR · BEAT · TICK</span>
        <span className="vv num">
          {head}
          <i>{tick}</i>
        </span>
      </div>

      <div className="vr" />

      <div className="tr">
        <button
          className="tb"
          onClick={onPrev}
          title="Back to the start of the arrangement"
          aria-label="Back to start"
        >
          <SkipBack size={13} weight="regular" />
        </button>
        <button
          className={`tb play${playing ? " on" : ""}`}
          onClick={onPlay}
          title={playing ? "Pause: stops the clock where it is" : "Play from the playhead"}
          aria-label={playing ? "Pause" : "Play"}
        >
          {playing ? <Pause size={14} weight="fill" /> : <Play size={15} weight="regular" />}
        </button>
        <button
          className={`tb${loopOn ? " active" : ""}`}
          onClick={onLoop}
          title="Loop: plays the loop region round and round"
          aria-label="Loop"
        >
          <Repeat size={14} weight="regular" />
        </button>
        <button className="tb" onClick={onStop} title="Stop: returns the playhead to the start" aria-label="Stop">
          <Stop size={13} weight="regular" />
        </button>
        <button
          className="tb"
          onClick={onNext}
          title="To the end of the arrangement"
          aria-label="To end"
        >
          <SkipForward size={13} weight="regular" />
        </button>
        <button
          className="tb"
          onClick={onUndo}
          disabled={!canUndo}
          title={canUndo ? "Undo the last edit (Ctrl+Z)" : "Nothing to undo"}
          aria-label="Undo"
        >
          <ArrowUUpLeft size={13} weight="regular" />
        </button>
        <button
          className="tb"
          onClick={onRedo}
          disabled={!canRedo}
          title={canRedo ? "Redo (Ctrl+Shift+Z)" : "Nothing to redo"}
          aria-label="Redo"
        >
          <ArrowUUpRight size={13} weight="regular" />
        </button>
        <button
          className={`tb rec${recording ? " on" : ""}`}
          disabled={!canRecord}
          onClick={onRecord}
          title={recordHint}
          aria-label={countingIn > 0 ? "Cancel count-in" : recording ? "Stop recording" : "Record"}
        >
          <Record size={14} weight={stateWeight(recording || countingIn > 0)} />
        </button>
        {countingIn > 0 && (
          <span className="cin-count" title="Beats left before recording starts">
            {countingIn}
          </span>
        )}
        <button
          className={`tb cin${countIn > 0 ? " active" : ""}`}
          onClick={() => onCountIn((countIn + 1) % 3)}
          title={
            countIn > 0
              ? `Count-in: ${countIn} bar${countIn > 1 ? "s" : ""} of click before recording. Click for the next setting.`
              : "Count-in off: recording starts the moment you press record. Click for 1 bar."
          }
          aria-label={`Count-in: ${countIn === 0 ? "off" : `${countIn} bars`}`}
        >
          {countIn === 0 ? "OFF" : `${countIn} BAR`}
        </button>
      </div>

      <div className="vr" />

      <div className="rd">
        <span className="lb">TEMPO</span>
        <span className="vv num">
          <input
            className="tempo-in num"
            value={tempoText}
            inputMode="decimal"
            onFocus={() => {
              editing.current = true;
            }}
            onChange={(event) => setTempoText(event.target.value)}
            onBlur={commitTempo}
            onKeyDown={(event) => {
              if (event.key === "Enter") event.currentTarget.blur();
              if (event.key === "Escape") {
                editing.current = false;
                setTempoText((transport?.tempo ?? 120).toFixed(1));
                event.currentTarget.blur();
              }
            }}
            title="Project tempo in BPM (20-300)"
          />
          <u>BPM</u>
          <button
            className={`tap tap-tempo${tapping ? " on" : ""}`}
            onClick={onTapTempo}
            title="Tap in time with what you hear: the tempo follows your taps"
            aria-label="Tap tempo"
          >
            TAP
          </button>
        </span>
      </div>

      <div className="vr" />

      <div className="rd meter">
        <span className="lb">METER</span>
        <span className="vv num">
          <button
            className="tap"
            onClick={onMeter}
            title="Project meter: click to step through 4/4, 3/4, 5/4, 6/8, 7/8 and 12/8"
            aria-label="Project meter"
          >
            {timeSig[0]}/{timeSig[1]}
          </button>
        </span>
      </div>

      <div className="vr" />

      <div className="proj">
        <span className="lb">PROJECT</span>
        <span className="pv">
          <span className="pname" title={projectName}>
            {projectName}
          </span>
          <i className="pstate">{saveState}</i>
        </span>
      </div>

      <div className="mst">
        <div className="mst-block">
          <span className="lb2">MASTER</span>
          <MasterLeds db={meterDb} />
        </div>
        <div className="mst-block">
          <span className="lb2">PEAK</span>
          <span className="db num">{formatDb(meterDb).replace(" dB", "")}</span>
        </div>
        <button
          className="abtn"
          onClick={onExport}
          disabled={busy}
          title="Export the mix to an audio file"
        >
          <Export size={12} weight="regular" />
          {menuStyle !== "bar" && <span>EXPORT</span>}
        </button>
        <button className="abtn" onClick={onImport} disabled={busy} title="Import an audio file">
          <UploadSimple size={12} weight="regular" />
          {menuStyle !== "bar" && <span>IMPORT</span>}
        </button>
        <button className="abtn acc" onClick={onSave} title="Save the project to its file">
          <FloppyDisk size={12} weight="regular" />
          {menuStyle !== "bar" && <span>SAVE</span>}
        </button>
        {menuStyle === "sheet" && <AppMenu groups={menu} />}
      </div>
    </header>
  );
}
