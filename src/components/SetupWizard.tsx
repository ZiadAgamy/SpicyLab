import { useEffect, useMemo, useState } from "react";
import { CheckCircle, Circle, Plugs, Waveform } from "@phosphor-icons/react";
import * as api from "../lib/api";
import type { TrackKind } from "../lib/types";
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

export function savedLibrary(): string[] | null {
  try {
    const raw = localStorage.getItem(LIBRARY_KEY);
    if (!raw) return null;
    const list = JSON.parse(raw);
    return Array.isArray(list) ? list.map(String) : null;
  } catch {
    return null;
  }
}

const STEPS = ["Audio", "Library", "Start"] as const;

/**
 * First-run setup: what the engine is doing, which plugins appear in the
 * browser, and what the project starts with. Every control here is real; the
 * output device and buffer size are shown read-only because the engine takes
 * them from the system for now.
 */
export default function SetupWizard({ open, onClose, emptyProject, onStart }: Props) {
  const [step, setStep] = useState(0);
  const [status, setStatus] = useState<api.EngineStatus | null>(null);
  const [plugins, setPlugins] = useState<api.VstInfo[]>([]);
  const [chosen, setChosen] = useState<Record<string, boolean>>({});
  const [start, setStart] = useState<TrackKind | null>("instrument");
  const [tone, setTone] = useState(false);

  useEffect(() => {
    if (!open) return;
    api.engineStatus().then(setStatus).catch(() => undefined);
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
  }, [open]);

  const picked = useMemo(
    () => plugins.filter((plugin) => chosen[plugin.uid]).map((plugin) => plugin.uid),
    [plugins, chosen],
  );

  if (!open) return null;

  const finish = () => {
    try {
      localStorage.setItem(LIBRARY_KEY, JSON.stringify(picked));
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
                <b>{status ? `${status.device} · ${status.host}` : "reading…"}</b>
                <span>Sample rate</span>
                <b>{status ? `${status.sample_rate} Hz` : "—"}</b>
                <span>Channels</span>
                <b>{status ? `${status.channels}` : "—"}</b>
                <span>Buffer</span>
                <b>{status ? `${status.period_frames} frames` : "—"}</b>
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
                <span className="setup-note">
                  Output device and buffer size come from the system for now; choosing them by hand
                  is not built yet.
                </span>
              </div>
            </div>
          )}

          {step === 1 && (
            <div className="setup-panel">
              <p className="modal-text">
                These plugins are installed on this machine. Untick any you do not want in the
                browser; the built-in effects stay either way.
              </p>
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
