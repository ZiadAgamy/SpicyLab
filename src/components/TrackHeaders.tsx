export default function TrackHeaders() {
  return (
    <aside className="tracks">
      <div className="tracks-head">
        <span className="section-label">Tracks</span>
        <button className="btn ghost small" disabled title="Adding tracks arrives with the clip engine">
          + Track
        </button>
      </div>
      <div className="tracks-body">
        <p className="empty-note">No tracks yet.</p>
        <p className="empty-sub">Track headers, faders and routing land in the next phase.</p>
      </div>
    </aside>
  );
}
