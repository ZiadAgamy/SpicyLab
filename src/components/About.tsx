import { X } from "@phosphor-icons/react";
import { APP_VERSION } from "../lib/version";
import { ACTION_WEIGHT } from "../lib/icons";
import barlowOfl from "../assets/fonts/OFL-Barlow.txt?raw";
import barlowCondensedOfl from "../assets/fonts/OFL-BarlowCondensed.txt?raw";
import jetbrainsOfl from "../assets/fonts/OFL-JetBrainsMono.txt?raw";

type Props = {
  open: boolean;
  onClose: () => void;
};

const FACES = [
  { name: "Barlow", weights: "400, 500, 600", licence: barlowOfl },
  { name: "Barlow Condensed", weights: "500, 600, 700", licence: barlowCondensedOfl },
  { name: "JetBrains Mono", weights: "400, 500, 700", licence: jetbrainsOfl },
];

export default function About({ open, onClose }: Props) {
  if (!open) return null;
  return (
    <div className="modal-backdrop" onPointerDown={onClose}>
      <div className="modal" onPointerDown={(event) => event.stopPropagation()}>
        <div className="modal-head">
          <span className="modal-title">About SpicyLab</span>
          <button className="tiny" onClick={onClose} title="Close">
            <X size={13} weight={ACTION_WEIGHT} />
          </button>
        </div>

        <div className="modal-body">
          <p className="modal-lead">SpicyLab {APP_VERSION}</p>
          <p className="modal-text">
            A desktop digital audio workstation for Linux. Projects are <code>.spicy</code> files
            that keep their samples in a folder beside them, with a sha256 per sample so a moved or
            edited file is caught instead of silently playing the wrong audio.
          </p>

          <p className="modal-heading">Typefaces</p>
          <p className="modal-text">
            The app bundles three typefaces, all under the SIL Open Font License 1.1. They are
            shipped inside the app, never fetched at runtime, and their licence text is reproduced
            below as the licence requires.
          </p>

          {FACES.map((face) => (
            <details className="modal-face" key={face.name}>
              <summary>
                {face.name} <span>{face.weights}</span>
              </summary>
              <pre className="modal-licence">{face.licence}</pre>
            </details>
          ))}
        </div>
      </div>
    </div>
  );
}
