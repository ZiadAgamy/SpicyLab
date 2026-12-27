import { useEffect, useState } from "react";
import { X } from "@phosphor-icons/react";
import * as api from "../lib/api";
import type { ProjectMeta } from "../lib/types";
import { ACTION_WEIGHT } from "../lib/icons";

const EMPTY: ProjectMeta = { title: "", artist: "", album: "", genre: "", cover: "" };

type Props = {
  open: boolean;
  meta: ProjectMeta | undefined;
  onClose: () => void;
  onSave: (meta: ProjectMeta) => void;
};

/** The song's details, which the exported file carries as tags and a cover. */
export default function Details({ open, meta, onClose, onSave }: Props) {
  const [draft, setDraft] = useState<ProjectMeta>(meta ?? EMPTY);

  // Opening the dialog shows what the project holds now.
  useEffect(() => {
    if (open) setDraft({ ...EMPTY, ...(meta ?? {}) });
  }, [open, meta]);

  if (!open) return null;

  const set = (key: keyof ProjectMeta, value: string) =>
    setDraft((current) => ({ ...current, [key]: value }));

  const choose = async () => {
    try {
      const path = await api.pickCoverImage();
      if (path) set("cover", path);
    } catch (reason) {
      set("cover", String(reason));
    }
  };

  const coverName = draft.cover.split(/[\\/]/).pop() ?? "";

  return (
    <div className="modal-backdrop" onPointerDown={onClose}>
      <div
        className="modal modal-new"
        onPointerDown={(event) => event.stopPropagation()}
        onKeyDown={(event) => {
          if (event.key === "Escape") onClose();
          if (event.key === "Enter") onSave(draft);
        }}
      >
        <div className="modal-head">
          <span className="modal-title">Project details</span>
          <button className="tiny" onClick={onClose} title="Close">
            <X size={13} weight={ACTION_WEIGHT} />
          </button>
        </div>

        <div className="modal-body">
          <label className="np-field">
            <span>Title</span>
            <input
              value={draft.title}
              placeholder="Song title"
              onChange={(event) => set("title", event.target.value)}
            />
          </label>
          <label className="np-field">
            <span>Artist</span>
            <input
              value={draft.artist}
              placeholder="Who made it"
              onChange={(event) => set("artist", event.target.value)}
            />
          </label>
          <label className="np-field">
            <span>Album</span>
            <input
              value={draft.album}
              placeholder="Album or release"
              onChange={(event) => set("album", event.target.value)}
            />
          </label>
          <label className="np-field">
            <span>Genre</span>
            <input
              value={draft.genre}
              placeholder="Genre"
              onChange={(event) => set("genre", event.target.value)}
            />
          </label>

          <p className="modal-heading">Cover</p>
          <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
            <input
              style={{ flex: 1 }}
              value={draft.cover}
              placeholder="An image file, or choose one"
              onChange={(event) => set("cover", event.target.value)}
            />
            <button className="abtn" onClick={() => void choose()}>
              Choose…
            </button>
            {draft.cover ? (
              <button className="abtn" onClick={() => set("cover", "")}>
                Clear
              </button>
            ) : null}
          </div>

          <p className="modal-text">
            These travel with the exported file: title, artist, album and genre as tags, and the
            cover as the front picture. {coverName ? `Cover: ${coverName}.` : ""}
          </p>
        </div>

        <div className="modal-foot">
          <button className="abtn" onClick={onClose}>
            Cancel
          </button>
          <button className="abtn acc" onClick={() => onSave(draft)}>
            Save details
          </button>
        </div>
      </div>
    </div>
  );
}
