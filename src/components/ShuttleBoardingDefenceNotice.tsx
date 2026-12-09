import { vesselName } from '@/lib/personName';
import type { ShuttleBoardingDefenceNotice as Notice } from '@/types/game';

const teams = (count: number) => `${count} Security Team${count === 1 ? '' : 's'}`;

/** #596 (risk review S4b): what the craft's holder reads about its Security Teams in a boarding defence. */
function shuttleBoardingDefenceCopy(notice: Notice): string {
  const ship = `the ${vesselName(notice.shipId)}`;
  const carries = typeof notice.securityTeamsAfter === 'number'
    ? ` This craft now carries ${teams(notice.securityTeamsAfter)}.` : '';
  if (notice.status === 'committed') {
    return `Boarding defence // ${teams(notice.committed)} from this craft ${notice.committed === 1 ? 'is' : 'are'} ` +
      `defending ${ship} against Wolf boarders.`;
  }
  if (notice.status === 'settled') {
    return `Boarding defence // The facilitator settled the boarding of ${ship} at the table.` +
      (carries || ' Ask the facilitator how many Security Teams this craft carries.');
  }
  const lost = notice.lost ?? 0;
  const returned = notice.returned ?? notice.committed - lost;
  const outcome = notice.committed === 1
    ? `The Security Team this craft sent to defend ${ship} ${lost === 1 ? 'was lost' : 'came back'}.`
    : `${lost} of the ${notice.committed} Security Teams this craft sent to defend ${ship} ` +
      `${lost === 1 ? 'was' : 'were'} lost; ${returned} came back.`;
  return `Boarding defence // ${outcome}${carries}`;
}

export default function ShuttleBoardingDefenceNotice({ notice }: { readonly notice: Notice }) {
  return <div className="console-workspace__status console-workspace__status--boarding-defence" role="status"
    aria-label="Boarding defence">
    <p>{shuttleBoardingDefenceCopy(notice)}</p>
  </div>;
}
