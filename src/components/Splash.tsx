import mark from "../assets/splash-mark.png";

type Props = {
  visible: boolean;
  error: string | null;
};

/**
 * Short opening animation on the pepper mark. It is driven only by the app's
 * ready state: the moment the engine and the project are in, it fades out. No
 * progress bar, no fixed delay, and if the engine failed it steps aside and
 * lets the app show the error.
 */
export default function Splash({ visible, error }: Props) {
  return (
    <div className={`splash${visible ? "" : " gone"}`} aria-hidden={!visible}>
      <div className="splash-inner">
        <img className="splash-mark" src={mark} alt="" />
        <div className="splash-rule">
          <span />
        </div>
        <div className="splash-name">SpicyLab</div>
        {error && <div className="splash-error">{error}</div>}
      </div>
    </div>
  );
}
