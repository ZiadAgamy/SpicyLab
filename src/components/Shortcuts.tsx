import { useEffect } from "react";
import { X } from "@phosphor-icons/react";
import { ACTION_WEIGHT } from "../lib/icons";

type Row = { keys: string[]; what: string };
type Group = { title: string; rows: Row[] };

/** Every key SpicyLab listens for, kept next to the code that listens for it. */
const GROUPS: Group[] = [
  {
    title: "Playback",
    rows: [{ keys: ["Space"], what: "Play, or stop where it is" }],
  },
  {
    title: "Clips",
    rows: [
      { keys: ["Click"], what: "Select a clip" },
      { keys: ["Shift", "Click"], what: "Add a clip to the selection, or take it out again" },
      { keys: ["Ctrl", "A"], what: "Select every clip in the arrangement" },
      { keys: ["Ctrl", "C"], what: "Copy the selected clips" },
      { keys: ["Ctrl", "V"], what: "Paste them at the playhead" },
      { keys: ["Ctrl", "D"], what: "Duplicate the selected clips" },
      { keys: ["S"], what: "Split the selected clip at the playhead" },
      { keys: ["Q"], what: "Quantize the selected clips to the grid" },
      { keys: ["Delete"], what: "Delete the selected clips" },
      { keys: ["Left"], what: "Move the selection one grid step earlier" },
      { keys: ["Right"], what: "Move the selection one grid step later" },
      { keys: ["Shift", "Left/Right"], what: "Move it a sixteenth, for fine placing" },
    ],
  },
  {
    title: "Undo",
    rows: [
      { keys: ["Ctrl", "Z"], what: "Undo" },
      { keys: ["Ctrl", "Shift", "Z"], what: "Redo" },
      { keys: ["Ctrl", "Y"], what: "Redo, the other way" },
    ],
  },
  {
    title: "Piano roll",
    rows: [{ keys: ["Delete"], what: "Delete the selected notes" }],
  },
  {
    title: "Playing the instrument",
    rows: [
      {
        keys: ["A", "W", "S", "E", "D", "F", "T", "G", "Y", "H", "U", "J", "K"],
        what: "The QWERTY row plays C to C on the selected instrument while the instrument dock is open. S and Q are notes there, so split and quantize wait until it is closed.",
      },
    ],
  },
  {
    title: "The app",
    rows: [
      { keys: ["Esc"], what: "Close a menu, a list or a dialog" },
      { keys: ["Ctrl", "Q"], what: "Quit SpicyLab, with a confirmation" },
    ],
  },
];

export default function Shortcuts({ open, onClose }: { open: boolean; onClose: () => void }) {
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div className="modal-backdrop" onPointerDown={onClose}>
      <div className="modal modal-shortcuts" onPointerDown={(event) => event.stopPropagation()}>
        <div className="modal-head">
          <span className="modal-title">Keyboard shortcuts</span>
          <button className="tiny" onClick={onClose} title="Close">
            <X size={13} weight={ACTION_WEIGHT} />
          </button>
        </div>
        <div className="modal-body">
          {GROUPS.map((group) => (
            <div className="sc-group" key={group.title}>
              <span className="sc-title">{group.title}</span>
              {group.rows.map((row) => (
                <div className="sc-row" key={`${group.title}-${row.what}`}>
                  <span className="sc-keys">
                    {row.keys.map((key) => (
                      <kbd className="sc-key" key={key}>
                        {key}
                      </kbd>
                    ))}
                  </span>
                  <span className="sc-what">{row.what}</span>
                </div>
              ))}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
