import { Link } from 'react-router-dom';

/** The server's own refusal while a member waits to be placed (#654). */
const PRESS_HELD_REASON = 'Press opens once the facilitator places you in your part of the fleet.';

/** The Press card while the member waits to be placed in a part of a split fleet (#654). */
export function HeldPressCard() {
  return (
    <button
      type="button"
      className="role-card role-card--held cic-frame"
      disabled
      aria-label="Press Officer"
      aria-describedby="press-held-reason"
    >
      <span className="role-card__name">Press Officer</span>
      <span className="role-card__description">
        SNN // Unaffiliated Independent Press Shuttle
      </span>
      <span className="role-card__reason" id="press-held-reason">{PRESS_HELD_REASON}</span>
      <span className="role-card__status">AWAITING PLACEMENT</span>
    </button>
  );
}

/**
 * #645 (from #654): a member held for placement cannot take the Press. Typing its route, `#/press` or its shuttle
 * alias (review N4), shows the same closed card as the role screen, with the reason and a way back, rather than
 * a console the server would refuse.
 */
export default function HeldPressPage({ sessionName }: { readonly sessionName: string }) {
  return (
    <main className="session-mode held-press">
      <div className="session-mode__panel cic-frame">
        <Link className="session-mode__back cic-text-button" to="/console">
          Back to stations
        </Link>
        <p className="eyebrow">{sessionName}</p>
        <h1 className="role-select__title">Press</h1>
        <div className="role-select__grid">
          <HeldPressCard />
        </div>
      </div>
    </main>
  );
}
