import { useEffect, useMemo, useState } from "react";
import { X } from "@phosphor-icons/react";
import { ACTION_WEIGHT } from "../lib/icons";
import { TEMPLATES } from "../lib/templates";

type Props = {
  open: boolean;
  onClose: () => void;
  onCreate: (templateId: string, name: string) => void;
};

/**
 * New project: start from nothing, or from a template that already has its
 * tracks and a part written. The file is chosen after this, so the project
 * lands where he says it should.
 */
export default function NewProject({ open, onClose, onCreate }: Props) {
  const [picked, setPicked] = useState(TEMPLATES[0].id);
  const [name, setName] = useState(TEMPLATES[0].suggest);
  const [typed, setTyped] = useState(false);

  // Opening the dialog again starts from the same place every time.
  useEffect(() => {
    if (!open) return;
    setPicked(TEMPLATES[0].id);
    setName(TEMPLATES[0].suggest);
    setTyped(false);
  }, [open]);

  const template = useMemo(
    () => TEMPLATES.find((item) => item.id === picked) ?? TEMPLATES[0],
    [picked]
  );

  if (!open) return null;

  const choose = (id: string) => {
    setPicked(id);
    // The name follows the template until he types one of his own.
    const next = TEMPLATES.find((item) => item.id === id);
    if (next && !typed) setName(next.suggest);
  };

  const create = () => onCreate(template.id, name.trim() || template.suggest);

  return (
    <div className="modal-backdrop" onPointerDown={onClose}>
      <div className="modal modal-new" onPointerDown={(event) => event.stopPropagation()}>
        <div className="modal-head">
          <span className="modal-title">New project</span>
          <button className="tiny" onClick={onClose} title="Close">
            <X size={13} weight={ACTION_WEIGHT} />
          </button>
        </div>

        <div className="modal-body">
          <label className="np-field">
            <span>Name</span>
            <input
              value={name}
              placeholder={template.suggest}
              onChange={(event) => {
                setName(event.target.value);
                setTyped(true);
              }}
              onKeyDown={(event) => {
                if (event.key === "Enter") create();
                if (event.key === "Escape") onClose();
              }}
            />
          </label>

          <p className="modal-text">
            Start from nothing, or from a template with its tracks and a part already written.
          </p>

          <div className="np-grid">
            {TEMPLATES.map((item) => (
              <button
                key={item.id}
                className={`setup-choice${picked === item.id ? " on" : ""}`}
                onClick={() => choose(item.id)}
              >
                <b>{item.name}</b>
                <span>{item.blurb}</span>
                <em className="np-meta">{item.meta}</em>
              </button>
            ))}
          </div>
        </div>

        <div className="modal-foot">
          <button className="abtn" onClick={onClose}>
            Cancel
          </button>
          <button className="abtn acc" onClick={create}>
            Create project…
          </button>
        </div>
      </div>
    </div>
  );
}
