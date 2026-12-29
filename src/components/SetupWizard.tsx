import { useEffect, useMemo, useRef, useState } from "react";
import { CheckCircle, Circle, PianoKeys, Plugs, SlidersHorizontal, Waveform } from "@phosphor-icons/react";
import * as api from "../lib/api";
import type { TrackKind } from "../lib/types";
import { SPICY_EFFECTS, SPICY_INSTRUMENTS } from "../lib/devices";
import { ACTION_WEIGHT } from "../lib/icons";

type Props = {
  open: boolean;
  onClose: () => void;
  /** Which tracks the project already has, so the last step can offer a start. */
  emptyProject: boolean;
  onStart: (kind: TrackKind | null) => void;
};

/** Where the library choice is kept between runs. */
export const LIBRARY_KEY = "spicylab.library";

/**
 * SpicyLab's own devices are kept under their own key, so a machine that has
 * only ever saved a plugin list still opens with every instrument and effect
 * in the browser.
 */
export const DEVICE_KEY = "spicylab.library.devices";

/**
 * Every plugin the machine had when the library was last chosen. A plugin
 * installed after that was never ticked off in the wizard, so it must not stay
 * hidden behind a list that predates it: the saved list keeps his choice and
 * anything newer is offered anyway.
 */
export const SEEN_KEY = "spicylab.library.seen";

function readList(key: string): string[] | null {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const list = JSON.parse(raw);
    return Array.isArray(list) ? list.map(String) : null;
  } catch {
    return null;
  }
}

export function savedLibrary(): string[] | null {
  return readList(LIBRARY_KEY);
}

export function savedDevices(): string[] | null {
  return readList(DEVICE_KEY);
}

export function savedSeen(): string[] | null {
  return readList(SEEN_KEY);
}


/**
 * A picker drawn in SpicyLab's own colours. The system's own popup paints its
 * blue highlight over the list and cannot be recoloured from the page, so the
 * list is drawn here: dark ground, bone text, the app's red on the chosen row.
 */
function SetupPicker({
  value,
  options,
  onChange,
  title,
}: {
  value: string;
  options: { value: string; label: string }[];
  onChange: (next: string) => void;
  title?: string;
}) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ top: number; left: number; width: number } | null>(null);
  const box = useRef<HTMLDivElement | null>(null);

  /** The wizard scrolls, so the list is placed against the window instead of
   * inside the panel, where it would be clipped. */
  const place = () => {
    const rect = box.current?.getBoundingClientRect();
    if (!rect) return;
    const rows = options.length * 26 + 8;
    const below = rect.bottom + 3;
    const top = below + rows > window.innerHeight - 8 ? Math.max(8, rect.top - rows - 3) : below;
    setPos({ top, left: rect.left, width: rect.width });
    setOpen(true);
  };

  useEffect(() => {
    if (!open) return;
    const away = (event: MouseEvent) => {
      if (box.current && !box.current.contains(event.target as Node)) setOpen(false);
    };
    const esc = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    window.addEventListener("mousedown", away);
    window.addEventListener("keydown", esc);
    return () => {
      window.removeEventListener("mousedown", away);
      window.removeEventListener("keydown", esc);
    };
  }, [open]);

  const chosen = options.find((item) => item.value === value);

  return (
    <div className="setup-picker" ref={box}>
      <button
        type="button"
        className="setup-select"
        title={title}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => (open ? setOpen(false) : place())}
      >
        <span>{chosen ? chosen.label : ""}</span>
        <i className="setup-caret" aria-hidden="true" />
      </button>
      {open && (
        <div
          className="setup-menu"
          role="listbox"
          style={{ top: pos?.top ?? 0, left: pos?.left ?? 0, minWidth: pos?.width ?? 0 }}
        >
          {options.map((item) => (
            <button
              key={item.value}
              type="button"
              role="option"
              aria-selected={item.value === value}
              className={`setup-option${item.value === value ? " on" : ""}`}
              onClick={() => {
                onChange(item.value);
                setOpen(false);
              }}
            >
              {item.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

const mb = (bytes: number) => `${(bytes / 1_048_576).toFixed(1)} MB`;

const STEPS = ["Audio", "Library", "Start"] as const;

/**
 * First-run setup: what the engine is doing, which plugins appear in the
 * browser, and what the project starts with. Every control here is real; the
 * output device and buffer size come from the engine and are kept for the next
 * start, which is when the engine opens the device again.
 */
export default function SetupWizard({ open, onClose, emptyProject, onStart }: Props) {
  const [step, setStep] = useState(0);
  const [status, setStatus] = useState<api.EngineStatus | null>(null);
  const [plugins, setPlugins] = useState<api.VstInfo[]>([]);
  const [chosen, setChosen] = useState<Record<string, boolean>>({});
  const [chosenDevices, setChosenDevices] = useState<Record<string, boolean>>({});
  const [start, setStart] = useState<TrackKind | null>("instrument");
  const [tone, setTone] = useState(false);
  // Audio: what the machine offers, what he picked, and what is saved.
  const [outputs, setOutputs] = useState<string[]>([]);
  const [outDevice, setOutDevice] = useState<string>("");
  const [buffer, setBuffer] = useState<number>(512);
  const [audioSaved, setAudioSaved] = useState<string>("");
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    api
      .engineStatus()
      .then((live) => {
        setStatus(live);
        // The engine reports the device and buffer it actually opened, so the
        // pickers start on the real values rather than on defaults.
        if (live.device) setOutDevice(live.device);
        if (live.period_frames) setBuffer(live.period_frames);
      })
      .catch(() => undefined);
    api
      .listOutputDevices()
      .then((list) => setOutputs(list))
      .catch(() => undefined);
    api
      .audioNotice()
      .then((note) => setNotice(note))
      .catch(() => undefined);
    api
      .vstScan()
      .then((list) => {
        setPlugins(list);
        const saved = savedLibrary();
        const next: Record<string, boolean> = {};
        for (const plugin of list) {
          next[plugin.uid] = saved === null ? true : saved.includes(plugin.uid);
        }
        setChosen(next);
      })
      .catch(() => setPlugins([]));
    // SpicyLab's own devices: everything ships with the program, so everything
    // starts ticked unless he unticked it last time.
    const savedDev = savedDevices();
    const devices: Record<string, boolean> = {};
    for (const item of [...SPICY_INSTRUMENTS, ...SPICY_EFFECTS]) {
      devices[item.id] = savedDev === null ? true : savedDev.includes(item.id);
    }
    setChosenDevices(devices);
  }, [open]);

  const picked = useMemo(
    () => plugins.filter((plugin) => chosen[plugin.uid]).map((plugin) => plugin.uid),
    [plugins, chosen],
  );

  const pickedDevices = useMemo(
    () =>
      [...SPICY_INSTRUMENTS, ...SPICY_EFFECTS]
        .filter((item) => chosenDevices[item.id] !== false)
        .map((item) => item.id),
    [chosenDevices],
  );

  const pickedBytes = useMemo(
    () =>
      [...SPICY_INSTRUMENTS, ...SPICY_EFFECTS]
        .filter((item) => chosenDevices[item.id] !== false)
        .reduce((sum, item) => sum + item.size_bytes, 0),
    [chosenDevices],
  );

  if (!open) return null;

  const finish = () => {
    try {
      localStorage.setItem(LIBRARY_KEY, JSON.stringify(picked));
      localStorage.setItem(DEVICE_KEY, JSON.stringify(pickedDevices));
      localStorage.setItem(SEEN_KEY, JSON.stringify(plugins.map((plugin) => plugin.uid)));
      localStorage.setItem("spicylab.setup", "done");
    } catch {
      // A browser that refuses storage still gets a working session; the
      // library simply shows everything next time.
    }
    if (tone) {
      void api.setTestTone(false).catch(() => undefined);
    }
    if (emptyProject) onStart(start);
    onClose();
  };

  return (
    <div className="modal-backdrop" onPointerDown={onClose}>
      <div className="modal modal-setup" onPointerDown={(event) => event.stopPropagation()}>
        <div className="modal-head">
          <span className="modal-title">Set up SpicyLab</span>
          <span className="setup-steps">
            {STEPS.map((label, index) => (
              <button
                key={label}
                className={`setup-step${index === step ? " on" : ""}`}
                onClick={() => setStep(index)}
              >
                {label}
              </button>
            ))}
          </span>
        </div>

        <div className="modal-body">
          {step === 0 && (
            <div className="setup-panel">
              <p className="modal-text">
                This is the audio engine as it actually came up on this machine.
              </p>
              <div className="setup-grid">
                <span>Output</span>
                <SetupPicker
                  value={outDevice}
                  title="Which playback device the engine opens"
                  onChange={(next) => {
                    setOutDevice(next);
                    setAudioSaved("");
                  }}
                  options={[
                    {
                      value: "",
                      label: `System default${status ? ` (${status.device})` : ""}`,
                    },
                    ...outputs.map((name) => ({ value: name, label: name })),
                  ]}
                />
                <span>Sample rate</span>
                <b>{status ? `${status.sample_rate} Hz` : "—"}</b>
                <span>Channels</span>
                <b>{status ? `${status.channels}` : "—"}</b>
                <span>Buffer</span>
                <SetupPicker
                  value={String(buffer)}
                  title="Audio block size. Smaller is tighter, larger is safer."
                  onChange={(next) => {
                    setBuffer(Number(next));
                    setAudioSaved("");
                  }}
                  options={[128, 256, 512, 1024, 2048].map((size) => ({
                    value: String(size),
                    label: `${size} frames`,
                  }))}
                />
                <span>Capture</span>
                <b>Change the microphone in Options → Mic input</b>
              </div>
              <div className="setup-row">
                <button
                  className={`abtn${tone ? " on" : ""}`}
                  onClick={() => {
                    const next = !tone;
                    setTone(next);
                    void api.setTestTone(next).catch(() => undefined);
                  }}
                  title="Play the engine's own test tone"
                >
                  <Waveform size={12} weight={ACTION_WEIGHT} />
                  {tone ? "Stop test tone" : "Test tone"}
                </button>
                <button
                  className="abtn"
                  onClick={() => {
                    void api
                      .saveAudioSettings(outDevice === "" ? null : outDevice, buffer)
                      .then(() => setAudioSaved("Saved. It applies the next time SpicyLab starts."))
                      .catch((error) => setAudioSaved(String(error)));
                  }}
                  title="Keep this output device and buffer size"
                >
                  Save audio settings
                </button>
                <span className="setup-note">
                  {audioSaved ||
                    "The choice is kept with your settings and used the next time SpicyLab starts."}
                </span>
                {notice && <span className="setup-note">{notice}</span>}
              </div>
            </div>
          )}

          {step === 1 && (
            <div className="setup-panel">
              <p className="modal-text">
                SpicyLab's own instruments and effects come with the program. Untick any you do not
                want in the browser; what is ticked here is what the browser lists.
              </p>

              <div className="setup-group">
                <span className="setup-head">SpicyLab instruments</span>
                <div className="setup-list">
                  {SPICY_INSTRUMENTS.map((device) => {
                    const on = chosenDevices[device.id] !== false;
                    return (
                      <button
                        key={device.id}
                        className={`setup-item${on ? " on" : ""}`}
                        title={device.blurb}
                        onClick={() =>
                          setChosenDevices({ ...chosenDevices, [device.id]: !on })
                        }
                      >
                        {on ? (
                          <CheckCircle size={13} weight="fill" />
                        ) : (
                          <Circle size={13} weight={ACTION_WEIGHT} />
                        )}
                        <PianoKeys size={12} weight={ACTION_WEIGHT} />
                        <span className="setup-item-name">{device.name}</span>
                        <span className="setup-item-kind">
                          Instrument · {mb(device.size_bytes)}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="setup-group">
                <span className="setup-head">SpicyLab effects</span>
                <div className="setup-list">
                  {SPICY_EFFECTS.map((effect) => {
                    const on = chosenDevices[effect.id] !== false;
                    return (
                      <button
                        key={effect.id}
                        className={`setup-item${on ? " on" : ""}`}
                        title={effect.blurb}
                        onClick={() =>
                          setChosenDevices({ ...chosenDevices, [effect.id]: !on })
                        }
                      >
                        {on ? (
                          <CheckCircle size={13} weight="fill" />
                        ) : (
                          <Circle size={13} weight={ACTION_WEIGHT} />
                        )}
                        <SlidersHorizontal size={12} weight={ACTION_WEIGHT} />
                        <span className="setup-item-name">{effect.name}</span>
                        <span className="setup-item-kind">Effect · {mb(effect.size_bytes)}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="setup-group">
                <span className="setup-head">Plugins on this machine</span>
                {plugins.length === 0 && (
                  <p className="modal-text">
                    No VST3 plugins found in <b>~/.vst3</b> or <b>/usr/lib/vst3</b>.
                  </p>
                )}
                <div className="setup-list">
                  {plugins.map((plugin) => {
                    const on = chosen[plugin.uid] !== false;
                    return (
                      <button
                        key={plugin.uid}
                        className={`setup-item${on ? " on" : ""}`}
                        onClick={() => setChosen({ ...chosen, [plugin.uid]: !on })}
                      >
                        {on ? (
                          <CheckCircle size={13} weight="fill" />
                        ) : (
                          <Circle size={13} weight={ACTION_WEIGHT} />
                        )}
                        <Plugs size={12} weight={ACTION_WEIGHT} />
                        <span className="setup-item-name">{plugin.name}</span>
                        <span className="setup-item-kind">
                          {plugin.instrument ? "Instrument" : "Effect"} · {plugin.vendor}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <p className="setup-note">
                {pickedDevices.length} of {SPICY_INSTRUMENTS.length + SPICY_EFFECTS.length} SpicyLab
                devices · {mb(pickedBytes)} · {picked.length} of {plugins.length} plugins
              </p>
            </div>
          )}

          {step === 2 && (
            <div className="setup-panel">
              {emptyProject ? (
                <>
                  <p className="modal-text">What should the empty project start with?</p>
                  <div className="setup-start">
                    {[
                      { kind: null as TrackKind | null, label: "Nothing", blurb: "No tracks at all" },
                      {
                        kind: "instrument" as TrackKind,
                        label: "An instrument",
                        blurb: "One instrument track, ready for notes",
                      },
                      {
                        kind: "audio" as TrackKind,
                        label: "An audio track",
                        blurb: "One track to record or drop a file onto",
                      },
                    ].map((option) => (
                      <button
                        key={option.label}
                        className={`setup-choice${start === option.kind ? " on" : ""}`}
                        onClick={() => setStart(option.kind)}
                      >
                        <b>{option.label}</b>
                        <span>{option.blurb}</span>
                      </button>
                    ))}
                  </div>
                </>
              ) : (
                <p className="modal-text">
                  This project already has tracks, so it opens as it is. The library choice still
                  applies.
                </p>
              )}
            </div>
          )}
        </div>

        <div className="modal-foot">
          <button
            className="abtn"
            onClick={() => setStep(Math.max(0, step - 1))}
            disabled={step === 0}
          >
            Back
          </button>
          {step < STEPS.length - 1 ? (
            <button className="abtn acc" onClick={() => setStep(step + 1)}>
              Next
            </button>
          ) : (
            <button className="abtn acc" onClick={finish}>
              Finish
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
