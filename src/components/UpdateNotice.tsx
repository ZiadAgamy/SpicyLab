import { X } from "@phosphor-icons/react";
import { ACTION_WEIGHT } from "../lib/icons";
import { APP_VERSION } from "../lib/version";

export type UpdateOffer = {
  version: string;
  notes?: string;
  url?: string;
};

type Props = {
  offer: UpdateOffer;
  onLater: () => void;
  onUpdate: () => void;
};

/**
 * A newer build is published. Nothing happens unless he picks it: Not now
 * closes this and leaves the app exactly as it is, and the same version is not
 * offered again.
 */
export default function UpdateNotice({ offer, onLater, onUpdate }: Props) {
  return (
    <div className="modal-backdrop" onPointerDown={onLater}>
      <div className="modal modal-update" onPointerDown={(event) => event.stopPropagation()}>
        <div className="modal-head">
          <span className="modal-title">Update available</span>
          <button className="tiny" onClick={onLater} title="Not now">
            <X size={13} weight={ACTION_WEIGHT} />
          </button>
        </div>

        <div className="modal-body">
          <p className="modal-text">
            SpicyLab {offer.version} is out. You are on {APP_VERSION}.
          </p>
          {offer.notes ? <p className="modal-text dim">{offer.notes}</p> : null}
        </div>

        <div className="modal-foot">
          <button className="abtn" onClick={onLater}>
            Not now
          </button>
          <button className="abtn acc" onClick={onUpdate}>
            Update now
          </button>
        </div>
      </div>
    </div>
  );
}
