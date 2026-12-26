import { useEffect, useRef, useState } from "react";
import {
  CaretDown,
  Eye,
  FloppyDisk,
  FolderOpen,
  PencilSimple,
  Plus,
  Question,
  Sliders,
} from "@phosphor-icons/react";
import type { Icon } from "@phosphor-icons/react";
import { ACTION_WEIGHT } from "../lib/icons";
import type { MenuGroup, MenuItem } from "./AppMenu";

/** How the app menu is drawn. */
export type MenuBarStyle = "sheet" | "bar" | "strip";

/** Where the command strip sits in the window. */
export type MenuBarPosition = "top" | "strip" | "bottom";

export const MENU_POSITIONS: { value: MenuBarPosition; label: string; hint: string }[] = [
  { value: "top", label: "Top of the window", hint: "Above everything, as the first row" },
  { value: "strip", label: "Under the transport", hint: "Below the top bar, above the arrangement" },
  { value: "bottom", label: "Above the mixer", hint: "At the foot of the arrangement, over the dock" },
];

export const MENU_STYLES: { value: MenuBarStyle; label: string; hint: string }[] = [
  {
    value: "sheet",
    label: "Compact sheet",
    hint: "One ... button opens a sheet with the six menus inside",
  },
  {
    value: "bar",
    label: "Spelled-out bar",
    hint: "File Edit Add View Options Help inline in the top bar",
  },
  {
    value: "strip",
    label: "Command strip",
    hint: "A wider bar under the transport, each menu a labelled group",
  },
];

const ICONS: Record<string, Icon> = {
  File: FolderOpen,
  Edit: PencilSimple,
  Add: Plus,
  View: Eye,
  Options: Sliders,
  Help: Question,
};

/** The list a menu opens, with the shortcut beside each item. */
function MenuList({
  group,
  wide,
  onDone,
}: {
  group: MenuGroup;
  wide?: boolean;
  onDone: () => void;
}) {
  return (
    <div className={`menupanel${wide ? " wide" : ""}`}>
      <div className="menupanel-title">{group.label}</div>
      {group.items.map((item: MenuItem) => (
        <button
          key={item.label}
          className="menu-item"
          disabled={item.disabled}
          title={item.disabled ? (item.hint ?? "Not built yet") : item.hint}
          onClick={() => {
            if (item.disabled) return;
            onDone();
            item.onSelect?.();
          }}
        >
          <span className="menu-item-label">{item.label}</span>
          {item.keys && <span className="menu-keys">{item.keys}</span>}
        </button>
      ))}
    </div>
  );
}

/** Closes an open menu on a click outside it, or on Escape. */
function useDismiss(open: boolean, root: React.RefObject<HTMLDivElement | null>, close: () => void) {
  useEffect(() => {
    if (!open) return;
    const onDown = (event: MouseEvent) => {
      if (root.current && !root.current.contains(event.target as Node)) close();
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") close();
    };
    window.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [open, root, close]);
}

/**
 * Option 2: the six names spelled out in the top bar as metal tabs with
 * hairline separators, each opening its list underneath.
 */
export function MenuTabs({ groups }: { groups: MenuGroup[] }) {
  const [open, setOpen] = useState<number | null>(null);
  const root = useRef<HTMLDivElement | null>(null);
  useDismiss(open !== null, root, () => setOpen(null));

  return (
    <div className="menutabs" ref={root}>
      {groups.map((group, index) => (
        <div className="menutab-wrap" key={group.label}>
          <button
            className={`menutab${open === index ? " on" : ""}`}
            onClick={() => setOpen((current) => (current === index ? null : index))}
            onMouseEnter={() => {
              if (open !== null) setOpen(index);
            }}
            title={`${group.label} menu`}
          >
            {group.label}
          </button>
          {open === index && <MenuList group={group} onDone={() => setOpen(null)} />}
        </div>
      ))}
    </div>
  );
}

/**
 * Option 3: a wider command strip under the transport. Each menu is a labelled
 * group with its icon, and every item shows its shortcut beside it.
 */
export function MenuStrip({ groups }: { groups: MenuGroup[] }) {
  const [open, setOpen] = useState<number | null>(null);
  const root = useRef<HTMLDivElement | null>(null);
  useDismiss(open !== null, root, () => setOpen(null));

  return (
    <div className="menustrip" ref={root}>
      {groups.map((group, index) => {
        const Icon = ICONS[group.label] ?? FloppyDisk;
        return (
          <div className="menu-group" key={group.label}>
            <button
              className={`menu-group-btn${open === index ? " on" : ""}`}
              onClick={() => setOpen((current) => (current === index ? null : index))}
              onMouseEnter={() => {
                if (open !== null) setOpen(index);
              }}
              title={`${group.label} menu`}
            >
              <Icon size={12} weight={ACTION_WEIGHT} />
              {group.label}
              <CaretDown size={8} weight={ACTION_WEIGHT} />
            </button>
            {open === index && <MenuList group={group} wide onDone={() => setOpen(null)} />}
          </div>
        );
      })}
      <span className="menu-strip-note">SPICYLAB · COMMANDS</span>
    </div>
  );
}
