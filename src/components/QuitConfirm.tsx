import { X } from "@phosphor-icons/react";
import { ACTION_WEIGHT } from "../lib/icons";

type Props = {
  open: boolean;
  onSave: () => void;
  onDiscard: () => void;
  onCancel: () => void;
};

/**
 * Closing the window with changes that were never written. Three ways out:
 * save then quit, quit and lose them, or go back and keep working. The window
 * stays open behind this, so Cancel really is "nothing happened".
 */
export default function QuitConfirm({ open, onSave, onDiscard, onCancel }: Props) {
  if (!open) return null;

  return (
    <div className="modal-backdrop" onPointerDown={onCancel}>
      <div className="modal modal-quit" onPointerDown={(event) => event.stopPropagation()}>
        <div className="modal-head">
          <span className="modal-title">Unsaved changes</span>
          <button className="tiny" onClick={onCancel} title="Back to the project">
            <X size={13} weight={ACTION_WEIGHT} />
          </button>
        </div>

        <div className="modal-body">
          <p className="modal-text">
            This project has changes that were not saved. Save them before quitting, quit without
            them, or go back to the project.
          </p>
        </div>

        <div className="modal-foot">
          <button className="abtn" onClick={onCancel}>
            Cancel
          </button>
          <button className="abtn" onClick={onDiscard}>
            Don&apos;t save
          </button>
          <button className="abtn acc" onClick={onSave}>
            Save
          </button>
        </div>
      </div>
    </div>
  );
}
