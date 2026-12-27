import { X } from "@phosphor-icons/react";
import type { OpenFailure } from "../lib/api";

const ACTION_WEIGHT = "bold" as const;

type Props = {
  failure: OpenFailure | null;
  onRecover: () => void;
  onStartEmpty: () => void;
};

/** The clock time the backup was written, in the shape the save state uses. */
function clock(when: number): string {
  const at = new Date(when * 1000);
  const today = new Date();
  const sameDay =
    at.getFullYear() === today.getFullYear() &&
    at.getMonth() === today.getMonth() &&
    at.getDate() === today.getDate();
  const time = `${String(at.getHours()).padStart(2, "0")}:${String(at.getMinutes()).padStart(2, "0")}`;
  return sameDay ? time : `${at.getDate()}/${at.getMonth() + 1} ${time}`;
}

/** Shown when the project given at launch could not be read. */
export default function OpenFailed({ failure, onRecover, onStartEmpty }: Props) {
  if (!failure) return null;
  return (
    <div className="modal-backdrop">
      <div className="modal modal-quit" onPointerDown={(event) => event.stopPropagation()}>
        <div className="modal-head">
          <span className="modal-title">Could not open {failure.name}</span>
          <button className="tiny" onClick={onStartEmpty} title="Start with an empty project">
            <X size={13} weight={ACTION_WEIGHT} />
          </button>
        </div>

        <div className="modal-body">
          <p className="modal-text">The file would not read as a project. {failure.message}</p>
          {failure.backup ? (
            <p className="modal-text">
              There is a backup from {clock(failure.backup.when)}, the state the project held before
              its last save. Recovering puts that copy back in place of the file that will not open.
            </p>
          ) : (
            <p className="modal-text">
              There is no backup beside this project to fall back on, so the only way on is an empty
              project.
            </p>
          )}
        </div>

        <div className="modal-foot">
          <button className="abtn" onClick={onStartEmpty}>
            Start empty
          </button>
          {failure.backup ? (
            <button className="abtn acc" onClick={onRecover}>
              Recover backup
            </button>
          ) : null}
        </div>
      </div>
    </div>
  );
}
