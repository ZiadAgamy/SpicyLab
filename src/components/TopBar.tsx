import { DotsThree } from "@phosphor-icons/react";
import pepper from "../assets/pepper.png";
import { APP_VERSION } from "../lib/version";

type Props = {
  projectName: string;
  saveState: string;
};

export default function TopBar({ projectName, saveState }: Props) {
  return (
    <header className="topbar">
      <div className="brand">
        <img className="brand-logo" src={pepper} alt="" />
        <div className="brand-text">
          <span className="brand-name">SpicyLab</span>
          <span className="brand-version">v{APP_VERSION}</span>
        </div>
      </div>

      <div className="project">
        <span className="project-name">{projectName}</span>
        <span className="project-state">
          <span className="dot" />
          {saveState}
        </span>
      </div>

      <div className="topbar-right">
        <button className="btn ghost" disabled title="Projects save automatically for now">
          Save
        </button>
        <button className="btn ghost icon" disabled title="Project menu arrives in a later phase">
          <DotsThree size={18} weight="regular" />
        </button>
      </div>
    </header>
  );
}
