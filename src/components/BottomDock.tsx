const TABS = ["Mixer", "Piano roll", "Browser", "Editor"];

export default function BottomDock() {
  return (
    <section className="dock">
      <div className="dock-tabs">
        {TABS.map((tab, index) => (
          <button
            className={`dock-tab${index === 0 ? " current" : ""}`}
            key={tab}
            disabled
            title={`${tab} is not built yet`}
          >
            {tab}
          </button>
        ))}
        <span className="dock-note">not built yet</span>
      </div>
      <div className="dock-body">
        <span className="empty-note">Bottom dock placeholder.</span>
        <span className="empty-sub">Mixer, piano roll, browser and editor arrive in later phases.</span>
      </div>
    </section>
  );
}
