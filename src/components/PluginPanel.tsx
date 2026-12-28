import { useEffect, useMemo, useState } from "react";
import { X } from "@phosphor-icons/react";
import * as api from "../lib/api";
import type { VstRef } from "../lib/types";
import { ACTION_WEIGHT } from "../lib/icons";
import { Slider } from "./Controls";

type Props = {
  /** The channel the plugin sits on: a track id, or "master". */
  channel: string | null;
  title: string;
  plugin: VstRef | null;
  onClose: () => void;
  onBypass: (on: boolean) => void;
  onRemove: () => void;
  /** A parameter moved: the project now differs from what is on disk. */
  onChanged: () => void;
};

const LIMIT = 400;

/**
 * The panel for the VST3 plugin on a channel. Every slider writes a real
 * parameter on the running plugin; the values shown come back from the plugin
 * itself, in its own units.
 */
export default function PluginPanel({
  channel,
  title,
  plugin,
  onClose,
  onBypass,
  onRemove,
  onChanged,
}: Props) {
  const [params, setParams] = useState<api.VstParam[]>([]);
  const [query, setQuery] = useState("");
  const [dragging, setDragging] = useState<number | null>(null);
  const [local, setLocal] = useState<Record<number, number>>({});

  const refresh = () => {
    if (channel === null) return;
    api
      .vstParams(channel)
      .then((list) => {
        setParams(list);
        setLocal({});
      })
      .catch(() => setParams([]));
  };

  useEffect(() => {
    if (channel === null) return;
    setQuery("");
    setLocal({});
    refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [channel, plugin?.path]);

  const shown = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (needle === "") return params;
    return params.filter((param) => param.name.toLowerCase().includes(needle));
  }, [params, query]);

  if (channel === null) return null;

  const visible = shown.slice(0, LIMIT);

  return (
    <div className="modal-backdrop" onPointerDown={onClose}>
      <div className="modal modal-rack modal-plugin" onPointerDown={(event) => event.stopPropagation()}>
        <div className="modal-head plugin-head">
          <span className="modal-title">
            {plugin?.name ?? "Plugin"} · {title}
          </span>
          <button
            className={`fx-power${plugin?.enabled === false ? "" : " on"}`}
            onClick={() => onBypass(plugin?.enabled === false)}
            title={plugin?.enabled === false ? "Switch this plugin on" : "Bypass this plugin"}
          >
            {plugin?.enabled === false ? "Bypassed" : "On"}
          </button>
          <input
            className="plugin-filter"
            value={query}
            placeholder={`Filter ${params.length} parameters`}
            onChange={(event) => setQuery(event.target.value)}
            spellCheck={false}
          />
          <button
            className="abtn plugin-remove"
            onClick={onRemove}
            title="Take this plugin off the channel"
          >
            Remove plugin
          </button>
          <button className="tiny" onClick={onClose} title="Close">
            <X size={13} weight={ACTION_WEIGHT} />
          </button>
        </div>

        <div className="modal-body">
          <div className="plugin-foot">
            <button
              className="abtn plugin-remove"
              onClick={onRemove}
              title="Take this plugin off the channel"
            >
              Remove plugin
            </button>
          </div>
          {params.length === 0 && <p className="modal-text">This plugin reports no parameters.</p>}
          {params.length > 0 && visible.length === 0 && (
            <p className="modal-text">No parameter matches “{query}”.</p>
          )}
          {visible.map((param) => {
            const value = local[param.id] ?? param.value;
            return (
              <div className="fx-param plugin-param" key={param.id}>
                <span className="fx-label" title={param.name}>
                  {param.name || `Parameter ${param.id}`}
                </span>
                <div
                  onPointerUp={() => {
                    setDragging(null);
                    refresh();
                  }}
                  onPointerLeave={() => {
                    if (dragging === param.id) {
                      setDragging(null);
                      refresh();
                    }
                  }}
                >
                  <Slider
                    value={value}
                    onChange={(next) => {
                      setDragging(param.id);
                      setLocal((current) => ({ ...current, [param.id]: next }));
                      if (channel !== null) {
                        api.vstSetParam(channel, param.id, next).catch(() => {});
                        onChanged();
                      }
                    }}
                    title={`${param.name} on ${plugin?.name ?? "the plugin"}`}
                  />
                </div>
                <span className="fx-value num">
                  {dragging === param.id ? `${Math.round(value * 100)}%` : param.shown}
                  {param.unit && dragging !== param.id ? ` ${param.unit}` : ""}
                </span>
              </div>
            );
          })}
          {shown.length > LIMIT && (
            <p className="modal-text">
              Showing the first {LIMIT} of {shown.length} matches. Type in the filter to narrow it.
            </p>
          )}

        </div>
      </div>
    </div>
  );
}
