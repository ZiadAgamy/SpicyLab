import { useEffect, useState } from "react";
import { X } from "@phosphor-icons/react";
import { inputInfo, listInputDevices, setInputDevice, type InputInfo } from "../lib/api";
import { ACTION_WEIGHT } from "../lib/icons";

type Props = {
  open: boolean;
  onClose: () => void;
};

/**
 * Settings. Today it holds the audio input picker: the real capture devices the
 * machine reports, with the system default as its own choice. Switching reopens
 * the device inside the engine, so the line under the list is what is actually
 * open, not what was asked for.
 */
export default function Settings({ open, onClose }: Props) {
  const [devices, setDevices] = useState<string[]>([]);
  const [current, setCurrent] = useState<InputInfo | null>(null);
  const [chosen, setChosen] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setChosen(null);
    void listInputDevices()
      .then(setDevices)
      .catch(() => setDevices([]));
    void inputInfo()
      .then(setCurrent)
      .catch(() => setCurrent(null));
  }, [open]);

  if (!open) return null;

  const choose = (name: string | null) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    setInputDevice(name)
      .then((info) => {
        setCurrent(info);
        setChosen(name);
        if (info === null) {
          setError("That device did not open. Recording stays unavailable until one does.");
        }
      })
      .catch((reason) => setError(String(reason)))
      .finally(() => setBusy(false));
  };

  const rowClass = (name: string | null) =>
    chosen === name ? "device-row active" : "device-row";

  return (
    <div className="modal-backdrop" onPointerDown={onClose}>
      <div className="modal modal-narrow" onPointerDown={(event) => event.stopPropagation()}>
        <div className="modal-head">
          <span className="modal-title">Settings</span>
          <button className="tiny" onClick={onClose} title="Close">
            <X size={13} weight={ACTION_WEIGHT} />
          </button>
        </div>

        <div className="modal-body">
          <p className="modal-heading">Audio input</p>
          <div className="device-list">
            <button
              className={rowClass(null)}
              onClick={() => choose(null)}
              disabled={busy}
              title="Follow whatever the system calls its default input"
            >
              <span className="device-name">System default</span>
              <span className="device-meta">follows the system</span>
            </button>
            {devices.map((name) => (
              <button
                key={name}
                className={rowClass(name)}
                onClick={() => choose(name)}
                disabled={busy}
                title={`Capture from ${name}`}
              >
                <span className="device-name">{name}</span>
                <span className="device-meta">
                  {current !== null && current.device === name
                    ? `${current.channels} ch · ${current.sample_rate} Hz`
                    : ""}
                </span>
              </button>
            ))}
          </div>

          {devices.length === 0 && (
            <p className="modal-text">
              No capture devices were reported by the system, so recording cannot arm.
            </p>
          )}

          <p className="modal-text">
            {current !== null
              ? `Open now: ${current.device}, ${current.channels} ch at ${current.sample_rate} Hz.`
              : "No capture device is open. Recording cannot arm until one opens."}
          </p>
          {busy && <p className="modal-text">Switching device…</p>}
          {error !== null && <p className="modal-error">{error}</p>}
          <p className="modal-text modal-note">
            The choice lasts for this session. Saved preferences arrive with the settings file.
          </p>
        </div>
      </div>
    </div>
  );
}
