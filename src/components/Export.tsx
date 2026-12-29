import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { X } from "@phosphor-icons/react";
import { ACTION_WEIGHT } from "../lib/icons";

type Props = {
  open: boolean;
  busy: boolean;
  onClose: () => void;
  onExport: (format: string, bitDepth: number, bitrateKbps: number, stems: boolean) => void;
};

const FORMATS = [
  { id: "wav", label: "WAV", note: "lossless PCM", ready: true },
  { id: "mp3", label: "MP3", note: "LAME", ready: true },
  { id: "flac", label: "FLAC", note: "lossless, smaller", ready: true },
  { id: "ogg", label: "OGG", note: "Vorbis", ready: true },
  { id: "opus", label: "OPUS", note: "Ogg Opus", ready: true },
  { id: "m4a", label: "M4A", note: "AAC", ready: true },
];

const DEPTHS = [
  { value: 16, label: "16-bit" },
  { value: 24, label: "24-bit" },
  { value: 32, label: "32-bit float" },
];

const BITRATES = [128, 160, 192, 256, 320];

export default function Export({ open, busy, onClose, onExport }: Props) {
  const [format, setFormat] = useState("wav");
  const [depth, setDepth] = useState(24);
  const [bitrate, setBitrate] = useState(320);
  const [stems, setStems] = useState(false);

  // Every other dialog in the app closes on Escape; this one did not.
  useEffect(() => {
    if (!open || busy) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, busy, onClose]);

  if (!open) return null;
  return createPortal(
    <div className="modal-backdrop" onPointerDown={onClose}>
      <div className="modal export-modal" onPointerDown={(event) => event.stopPropagation()}>
        <div className="modal-head">
          <span className="modal-title">Export mix</span>
          <button className="tiny" onClick={onClose} title="Close">
            <X size={13} weight={ACTION_WEIGHT} />
          </button>
        </div>

        <div className="modal-body">
          <p className="modal-heading">Format</p>
          <div className="export-formats">
            {FORMATS.map((item) => (
              <button
                key={item.id}
                className={`export-fmt${format === item.id ? " on" : ""}`}
                disabled={!item.ready || busy}
                title={item.ready ? item.note : `${item.note}: not wired up yet`}
                onClick={() => setFormat(item.id)}
              >
                <b>{item.label}</b>
                <span>{item.note}</span>
              </button>
            ))}
          </div>

          {(format === "wav" || format === "flac") && (
            <>
              <p className="modal-heading">Bit depth</p>
              <div className="export-row">
                {DEPTHS.map((item) => (
                  <button
                    key={item.value}
                    className={`abtn${depth === item.value ? " on" : ""}`}
                    onClick={() => setDepth(item.value)}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </>
          )}

          {(format === "mp3" || format === "m4a" || format === "ogg" || format === "opus") && (
            <>
              <p className="modal-heading">Bitrate</p>
              <div className="export-row">
                {BITRATES.map((value) => (
                  <button
                    key={value}
                    className={`abtn${bitrate === value ? " on" : ""}`}
                    onClick={() => setBitrate(value)}
                  >
                    {value} kbps
                  </button>
                ))}
              </div>
            </>
          )}

          <p className="modal-heading">What to write</p>
          <button
            className={`setup-choice${stems ? " on" : ""}`}
            onClick={() => setStems(!stems)}
            disabled={busy}
          >
            <b>Every track on its own</b>
            <span>One file per track beside the mix, each with its own level and effects</span>
          </button>

          <p className="modal-text">
            Renders the whole arrangement from bar one to the end of the last clip, offline and
            faster than realtime, through the same mixer the app plays through.
          </p>

          <div className="export-actions">
            <button className="abtn" onClick={onClose} disabled={busy}>
              CANCEL
            </button>
            <button
              className="abtn acc"
              disabled={busy}
              onClick={() => onExport(format, depth, bitrate, stems)}
            >
              {busy ? "EXPORTING…" : stems ? "EXPORT MIX + TRACKS" : "EXPORT"}
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
}
