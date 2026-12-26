import { useEffect, useMemo, useState } from "react";
import { MagnifyingGlass, Plugs, ArrowClockwise } from "@phosphor-icons/react";
import * as api from "../lib/api";
import type { Track } from "../lib/types";
import { ACTION_WEIGHT } from "../lib/icons";
import { savedLibrary } from "./SetupWizard";

type Props = {
  selectedTrack: Track | null;
  /** Put a plugin on a channel: a track id, or "master". */
  onAdd: (channel: string, plugin: api.VstInfo) => void;
};

/**
 * The browser's plugin shelf. The list is read from the machine's VST3 folders
 * when the tab opens, so what is shown is what the engine can actually load.
 */
export default function Browser({ selectedTrack, onAdd }: Props) {
  const [plugins, setPlugins] = useState<api.VstInfo[] | null>(null);
  const [query, setQuery] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const scan = () => {
    setBusy(true);
    setError(null);
    api
      .vstScan()
      .then((list) => setPlugins(list))
      .catch((reason) => setError(String(reason)))
      .finally(() => setBusy(false));
  };

  useEffect(scan, []);

  const shown = useMemo(() => {
    // The setup wizard decides which plugins appear here; with no choice saved
    // yet, everything the machine has is offered.
    const library = savedLibrary();
    const list = (plugins ?? []).filter(
      (plugin) => library === null || library.includes(plugin.uid),
    );
    const needle = query.trim().toLowerCase();
    if (needle === "") return list;
    return list.filter(
      (plugin) =>
        plugin.name.toLowerCase().includes(needle) ||
        plugin.vendor.toLowerCase().includes(needle) ||
        plugin.category.toLowerCase().includes(needle),
    );
  }, [plugins, query]);

  const destination = selectedTrack ? selectedTrack.name : "the master bus";

  return (
    <div className="browser">
      <div className="browser-bar">
        <span className="browser-title">Plugins</span>
        <label className="browser-search">
          <MagnifyingGlass size={12} weight={ACTION_WEIGHT} />
          <input
            value={query}
            placeholder="Search plugins"
            onChange={(event) => setQuery(event.target.value)}
            spellCheck={false}
          />
        </label>
        <button className="abtn" onClick={scan} disabled={busy} title="Scan the VST3 folders again">
          <ArrowClockwise size={11} weight={ACTION_WEIGHT} />
          {busy ? "Scanning" : "Rescan"}
        </button>
        <span className="browser-dest">Adds to {destination}</span>
      </div>

      {error && <p className="browser-note error">{error}</p>}

      {plugins === null && !error && <p className="browser-note">Reading the VST3 folders…</p>}

      {plugins !== null && plugins.length === 0 && (
        <p className="browser-note">
          No VST3 plugins found. SpicyLab looks in <b>~/.vst3</b> and <b>/usr/lib/vst3</b>.
        </p>
      )}

      {shown.length > 0 && (
        <div className="browser-list">
          {shown.map((plugin) => {
            const target = plugin.instrument ? selectedTrack?.id ?? null : selectedTrack?.id ?? "master";
            const why =
              target === null
                ? "Pick a track first: this is an instrument"
                : `Add to ${target === "master" ? "the master bus" : selectedTrack?.name}`;
            return (
              <button
                key={`${plugin.uid}-${plugin.path}`}
                className="browser-row"
                disabled={target === null}
                title={why}
                onClick={() => {
                  if (target !== null) onAdd(target, plugin);
                }}
              >
                <Plugs size={13} weight={ACTION_WEIGHT} />
                <span className="browser-name">{plugin.name}</span>
                <span className="browser-vendor">{plugin.vendor}</span>
                <span className="browser-kind">{plugin.instrument ? "Instrument" : "Effect"}</span>
              </button>
            );
          })}
        </div>
      )}

      <div className="browser-samples">
        <span className="browser-title">Samples</span>
        <p className="browser-note">
          The starter sample packs and your own folders land here next; the shelf above is live now.
        </p>
      </div>
    </div>
  );
}
