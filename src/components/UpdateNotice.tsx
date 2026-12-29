import { X } from "@phosphor-icons/react";
import { ACTION_WEIGHT } from "../lib/icons";
import { APP_VERSION } from "../lib/version";
import type { UpdateOffer } from "../lib/update";

export type { UpdateOffer };

type Props = {
  offer: UpdateOffer;
  onLater: () => void;
  onUpdate: () => void;
};

/**
 * A newer build is published. Nothing happens unless he picks it: Not now
 * closes this and leaves the app exactly as it is, and the same version is not
 * offered again. A build that cannot install an update itself offers the
 * download page instead, and says so.
 */
export default function UpdateNotice({ offer, onLater, onUpdate }: Props) {
  const byHand = offer.mode === "page";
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
          {byHand ? (
            <p className="modal-text dim">
              This copy is updated by hand: the download page opens, and you install the new one
              over it.
            </p>
          ) : null}
        </div>

        <div className="modal-foot">
          <button className="abtn" onClick={onLater}>
            Not now
          </button>
          <button className="abtn acc" onClick={onUpdate}>
            {byHand ? "Open download page" : "Update now"}
          </button>
        </div>
      </div>
    </div>
  );
}
