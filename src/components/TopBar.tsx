import { APP_VERSION } from "../lib/version";

export default function TopBar() {
  return (
    <header className="topbar">
      <div className="brand">
        <div className="brand-mark">S</div>
        <div className="brand-text">
          <span className="brand-name">SpicyLab</span>
          <span className="brand-version">v{APP_VERSION}</span>
        </div>
      </div>

      <div className="project">
        <span className="project-name">Untitled project</span>
        <span className="project-state">
          <span className="dot" />
          not saved yet
        </span>
      </div>

      <div className="topbar-right">
        <button className="btn ghost" disabled title="Saving arrives with the project file phase">
          Save
        </button>
        <button className="btn ghost icon" disabled title="Project menu arrives in a later phase">
          ⋯
        </button>
      </div>
    </header>
  );
}
