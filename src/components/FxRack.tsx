import { useState } from "react";
import { Plus, X } from "@phosphor-icons/react";
import { FX_DEFS, fxDef, fxValue, newFxSlot, type FxSlot } from "../lib/fx";
import { effectName } from "../lib/devices";
import { ACTION_WEIGHT } from "../lib/icons";
import { Slider } from "./Controls";

type Props = {
  /** "master" for the master bus, otherwise the channel's track id. */
  target: string | null;
  title: string;
  slots: FxSlot[];
  onSlots: (slots: FxSlot[]) => void;
  onClose: () => void;
};

/**
 * The effect rack for one channel. Rows are drawn in the order the engine runs
 * them, so what is on top is heard first. Every slider writes a real parameter
 * the engine reads on the next block.
 */
export default function FxRack({ target, title, slots, onSlots, onClose }: Props) {
  const [adding, setAdding] = useState(false);
  if (target === null) return null;

  const patch = (index: number, next: FxSlot) => {
    const copy = slots.slice();
    copy[index] = next;
    onSlots(copy);
  };

  const add = (kind: string) => {
    onSlots([...slots, newFxSlot(kind)]);
    setAdding(false);
  };

  const remove = (index: number) => {
    onSlots(slots.filter((_, position) => position !== index));
  };

  const move = (index: number, delta: number) => {
    const next = slots.slice();
    const to = index + delta;
    if (to < 0 || to >= next.length) return;
    const [item] = next.splice(index, 1);
    next.splice(to, 0, item);
    onSlots(next);
  };

  return (
    <div className="modal-backdrop" onPointerDown={onClose}>
      <div className="modal modal-rack" onPointerDown={(event) => event.stopPropagation()}>
        <div className="modal-head">
          <span className="modal-title">Effects · {title}</span>
          <button className="tiny" onClick={onClose} title="Close">
            <X size={13} weight={ACTION_WEIGHT} />
          </button>
        </div>

        <div className="modal-body">
          {slots.length === 0 && (
            <p className="modal-text">
              No effects on this channel. Add one below; the signal runs through them top to
              bottom.
            </p>
          )}

          {slots.map((slot, index) => {
            const def = fxDef(slot.kind);
            if (def === undefined) return null;
            return (
              <div className={`fx-slot${slot.enabled ? "" : " off"}`} key={`${slot.kind}-${index}`}>
                <div className="fx-head">
                  <button
                    className={`fx-power${slot.enabled ? " on" : ""}`}
                    onClick={() => patch(index, { ...slot, enabled: !slot.enabled })}
                    title={slot.enabled ? "Switch this effect off" : "Switch this effect on"}
                  >
                    {effectName(def.kind, def.name)}
                  </button>
                  <span className="fx-blurb">{def.blurb}</span>
                  <div className="fx-tools">
                    <button className="tiny" onClick={() => move(index, -1)} title="Move up">
                      ↑
                    </button>
                    <button className="tiny" onClick={() => move(index, 1)} title="Move down">
                      ↓
                    </button>
                    <button className="tiny" onClick={() => remove(index)} title="Remove">
                      <X size={11} weight={ACTION_WEIGHT} />
                    </button>
                  </div>
                </div>
                <div className="fx-params">
                  {def.params.map((param) => {
                    const value = fxValue(slot, param);
                    const shown =
                      param.unit === "Hz" && value >= 1000
                        ? `${(value / 1000).toFixed(2)}k`
                        : `${value.toFixed(param.step < 1 ? 2 : 0)}`;
                    return (
                      <label className="fx-param" key={param.key}>
                        <span className="fx-label">{param.label}</span>
                        <Slider
                          value={(value - param.min) / (param.max - param.min)}
                          onChange={(next) => {
                            const raw = param.min + next * (param.max - param.min);
                            const snapped =
                              Math.round(raw / param.step) * param.step;
                            patch(index, {
                              ...slot,
                              params: { ...slot.params, [param.key]: snapped },
                            });
                          }}
                          title={`${effectName(def.kind, def.name)} ${param.label}`}
                        />
                        <span className="fx-value num">
                          {shown}
                          {param.unit === "Hz" ? " Hz" : param.unit === "" ? "" : ` ${param.unit}`}
                        </span>
                      </label>
                    );
                  })}
                </div>
              </div>
            );
          })}

          {adding ? (
            <div className="fx-picker">
              {FX_DEFS.map((def) => (
                <button key={def.kind} className="fx-pick" onClick={() => add(def.kind)}>
                  {effectName(def.kind, def.name)}
                </button>
              ))}
            </div>
          ) : (
            <button className="abtn fx-add" onClick={() => setAdding(true)}>
              <Plus size={11} weight="bold" /> Add effect
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
