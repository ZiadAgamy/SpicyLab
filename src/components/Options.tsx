import { useEffect, useState } from "react";
import { X } from "@phosphor-icons/react";
import { ACTION_WEIGHT } from "../lib/icons";
import {
  MENU_POSITIONS,
  MENU_STYLES,
  type MenuBarPosition,
  type MenuBarStyle,
} from "./MenuBar";
import { inputInfo, listInputDevices, setInputDevice, type InputInfo } from "../lib/api";

export type OptionsCategory = "menubar" | "audio" | "interface";

type Props = {
  menuStyle: MenuBarStyle;
  menuPosition: MenuBarPosition;
  zoom: number;
  onPreviewStyle: (style: MenuBarStyle) => void;
  onPreviewPosition: (position: MenuBarPosition) => void;
  onPreviewZoom: (px: number) => void;
  onApply: () => void;
  onCancel: () => void;
  initialCategory: OptionsCategory;
};

const CATEGORIES: { id: OptionsCategory; label: string }[] = [
  { id: "menubar", label: "MENU BAR" },
  { id: "audio", label: "AUDIO" },
  { id: "interface", label: "INTERFACE" },
];

const WORDS = ["File", "Edit", "Add", "View", "Options", "Help"];

/** A small drawing of what each menu-bar shape looks like, drawn from the same
 *  words the real bar uses. Picking one shows it on the real bar straight away. */
function StylePreview({
  style,
  label,
  hint,
  active,
  onPick,
}: {
  style: MenuBarStyle;
  label: string;
  hint: string;
  active: boolean;
  onPick: () => void;
}) {
  return (
    <button className={`setup-choice${active ? " on" : ""}`} onClick={onPick} title={hint}>
      <span className="opt-prev-draw">
        {style === "sheet" && (
          <span className="pv-sheet">
            <span className="pv-dots">···</span>
            <span className="pv-brand">SPICYLAB</span>
          </span>
        )}
        {style === "bar" && (
          <span className="pv-bar">
            {WORDS.map((word) => (
              <span className="pv-word" key={word}>
                {word}
              </span>
            ))}
          </span>
        )}
        {style === "strip" && (
          <span className="pv-strip">
            {WORDS.map((word) => (
              <span className="pv-grp" key={word}>
                <i />
                <b>{word}</b>
              </span>
            ))}
          </span>
        )}
      </span>
      <b>{label}</b>
      <span>{hint}</span>
    </button>
  );
}

/**
 * Preferences. Every control previews on the live window as it is touched, so
 * what the window looks like with the popup open is what Apply keeps. Cancel
 * puts the window back the way it was and stores nothing.
 */
export default function Options({
  menuStyle,
  menuPosition,
  zoom,
  onPreviewStyle,
  onPreviewPosition,
  onPreviewZoom,
  onApply,
  onCancel,
  initialCategory,
}: Props) {
  const [category, setCategory] = useState<OptionsCategory>(initialCategory);
  const [devices, setDevices] = useState<string[]>([]);
  const [current, setCurrent] = useState<InputInfo | null>(null);
  const [chosen, setChosen] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setCategory(initialCategory);
  }, [initialCategory]);

  useEffect(() => {
    void listInputDevices()
      .then(setDevices)
      .catch(() => setDevices([]));
    void inputInfo()
      .then(setCurrent)
      .catch(() => setCurrent(null));
  }, []);

  const apply = () => {
    if (busy) return;
    if (chosen === null) {
      onApply();
      return;
    }
    setBusy(true);
    setInputDevice(chosen)
      .catch(() => undefined)
      .finally(() => {
        setBusy(false);
        onApply();
      });
  };

  return (
    <div className="modal-backdrop" onPointerDown={onCancel}>
      <div className="modal modal-options" onPointerDown={(event) => event.stopPropagation()}>
        <div className="modal-head">
          <span className="modal-title">Options</span>
          <button className="tiny" onClick={onCancel} title="Close without keeping changes">
            <X size={13} weight={ACTION_WEIGHT} />
          </button>
        </div>

        <div className="opt-cats">
          {CATEGORIES.map((entry) => (
            <button
              key={entry.id}
              className={`abtn${category === entry.id ? " on" : ""}`}
              onClick={() => setCategory(entry.id)}
            >
              {entry.label}
            </button>
          ))}
        </div>

        <div className="modal-body opt-body">
          {category === "menubar" && (
            <>
              <p className="modal-heading">Menu bar shape</p>
              <div className="opt-previews">
                {MENU_STYLES.map((style) => (
                  <StylePreview
                    key={style.value}
                    style={style.value}
                    label={style.label}
                    hint={style.hint}
                    active={menuStyle === style.value}
                    onPick={() => onPreviewStyle(style.value)}
                  />
                ))}
              </div>
              <p className="modal-heading">Where it sits</p>
              <div className="opt-rows">
                {MENU_POSITIONS.map((position) => (
                  <button
                    key={position.value}
                    className={`setup-choice opt-row${menuPosition === position.value ? " on" : ""}`}
                    onClick={() => onPreviewPosition(position.value)}
                  >
                    <b>{position.label}</b>
                    <span>{position.hint}</span>
                  </button>
                ))}
              </div>
            </>
          )}

          {category === "audio" && (
            <>
              <p className="modal-heading">Audio input</p>
              <div className="opt-rows">
                <button
                  className={`setup-choice opt-row${chosen === null ? " on" : ""}`}
                  onClick={() => setChosen(null)}
                  title="Follow whatever the system calls its default input"
                >
                  <b>System default</b>
                  <span>follows the system</span>
                </button>
                {devices.map((name) => (
                  <button
                    key={name}
                    className={`setup-choice opt-row${chosen === name ? " on" : ""}`}
                    onClick={() => setChosen(name)}
                  >
                    <b>{name}</b>
                    <span>capture device</span>
                  </button>
                ))}
              </div>
              <p className="modal-text">
                {current
                  ? `Open now: ${current.device} · ${current.sample_rate} Hz · ${current.channels} ch`
                  : "No input is open right now."}
              </p>
            </>
          )}

          {category === "interface" && (
            <>
              <p className="modal-heading">Timeline zoom</p>
              <div className="opt-zoom">
                <input
                  className="opt-range"
                  type="range"
                  min={8}
                  max={120}
                  step={1}
                  value={Math.round(zoom)}
                  style={{ "--fill": `${Math.round(((zoom - 8) / 112) * 100)}%` } as React.CSSProperties}
                  onChange={(event) => onPreviewZoom(Number(event.target.value))}
                />
                <span className="opt-zoom-value">{Math.round(zoom)} px/beat</span>
              </div>
              <p className="modal-text">
                Drag to see the timeline widen or tighten. Apply keeps it, Cancel puts it back.
              </p>
            </>
          )}
        </div>

        <div className="modal-foot">
          <button className="abtn" onClick={onCancel} disabled={busy}>
            Cancel
          </button>
          <button className="abtn acc" onClick={apply} disabled={busy}>
            Apply
          </button>
        </div>
      </div>
    </div>
  );
}
