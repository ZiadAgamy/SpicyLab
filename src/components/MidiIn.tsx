import { useCallback, useEffect, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import * as api from "../lib/api";

/**
 * Hardware MIDI input. Lists the machine's sequencer ports, opens the one you
 * pick, and follows devices as they come and go. Notes themselves are handled
 * in App, so they play the selected instrument wherever the dock is.
 */
export default function MidiIn() {
  const [ports, setPorts] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [device, setDevice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    try {
      const list = await api.midiPorts();
      setPorts(list);
      setError(null);
      setDevice((current) => (current && list.includes(current) ? current : null));
    } catch (e) {
      setPorts([]);
      setError(String(e));
    }
  }, []);

  useEffect(() => {
    void refresh();
    const portsOff = listen<string[]>("midi-ports", (event) => {
      setPorts(event.payload);
      setError(null);
      setDevice((current) =>
        current && event.payload.includes(current) ? current : null
      );
    });
    const lostOff = listen<string>("midi-lost", () => {
      setDevice(null);
      setError("The MIDI device went away. Its notes were released.");
    });
    return () => {
      void portsOff.then((off) => off());
      void lostOff.then((off) => off());
    };
  }, [refresh]);

  const pick = useCallback(async (name: string) => {
    if (!name) return;
    setBusy(true);
    try {
      setDevice(await api.midiConnect(name));
      setError(null);
    } catch (e) {
      setDevice(null);
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }, []);

  const disconnect = useCallback(async () => {
    try {
      await api.midiDisconnect();
    } catch (e) {
      setError(String(e));
    } finally {
      setDevice(null);
    }
  }, []);

  const none = ports.length === 0;
  return (
    <div className="midi-in">
      <span className="mi-k">MIDI IN</span>
      <select
        className="mi-select"
        value={device ?? ""}
        disabled={none || busy}
        onChange={(event) => void pick(event.target.value)}
      >
        <option value="">
          {none ? "no MIDI sequencer on this machine" : "choose a device"}
        </option>
        {ports.map((port) => (
          <option key={port} value={port}>
            {port}
          </option>
        ))}
      </select>
      <button className="mi-btn" onClick={() => void refresh()} title="Look for devices again">
        RESCAN
      </button>
      {device && (
        <button className="mi-btn" onClick={() => void disconnect()}>
          DISCONNECT
        </button>
      )}
      <span className="mi-v num">
        {device ? `listening on ${device}` : error && ports.length > 0 ? error : `${ports.length} inputs`}
      </span>
    </div>
  );
}
