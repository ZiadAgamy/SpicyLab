import { useEffect, useRef, useState } from "react";
import { CaretRight, DotsThree } from "@phosphor-icons/react";
import { ACTION_WEIGHT, stateWeight } from "../lib/icons";

export type MenuItem = {
  label: string;
  onSelect?: () => void;
  /** Not built yet: shown, but greyed out. */
  disabled?: boolean;
  /** Why it is greyed out, shown on hover. */
  hint?: string;
  /** The shortcut that does the same thing, shown beside the item. */
  keys?: string;
};

export type MenuGroup = {
  label: string;
  items: MenuItem[];
};

type Props = {
  groups: MenuGroup[];
};

/**
 * The app menu. The top bar has no room for a row of words, so the whole
 * menu lives behind the last button: File, Edit, Add, View, Options, Help,
 * each with its own list. Anything the app cannot do yet is listed greyed out
 * with the reason on hover.
 */
export default function AppMenu({ groups }: Props) {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState<number | null>(null);
  const root = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (event: MouseEvent) => {
      if (root.current && !root.current.contains(event.target as Node)) {
        setOpen(false);
        setActive(null);
      }
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpen(false);
        setActive(null);
      }
    };
    window.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div className="appmenu" ref={root}>
      <button
        className={`abtn${open ? " on" : ""}`}
        onClick={() => setOpen((current) => !current)}
        title="Menu: File, Edit, Add, View, Options, Help"
      >
        <DotsThree size={14} weight={stateWeight(open)} />
      </button>
      {open && (
        <div className="appmenu-panel">
          <div className="appmenu-list">
            {groups.map((group, index) => (
              <button
                key={group.label}
                className={`appmenu-entry${active === index ? " on" : ""}`}
                onMouseEnter={() => setActive(index)}
                onClick={() => setActive(index)}
              >
                <span>{group.label}</span>
                <CaretRight size={9} weight={ACTION_WEIGHT} />
              </button>
            ))}
          </div>
          {active !== null && (
            <div className="appmenu-sub">
              {groups[active].items.map((item) => (
                <button
                  key={item.label}
                  className="appmenu-item"
                  disabled={item.disabled}
                  title={item.disabled ? (item.hint ?? "Not built yet") : item.hint}
                  onClick={() => {
                    if (item.disabled) return;
                    setOpen(false);
                    setActive(null);
                    item.onSelect?.();
                  }}
                >
                  {item.label}
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
