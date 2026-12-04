import {render,screen} from '@testing-library/react';
import {expect,it,vi} from 'vitest';
import ShipPlot from './ShipPlot';
vi.mock('./ContactPlot',()=>({default:({contacts}: {contacts: {tag:string}[]})=><div>{contacts.map(c=><span key={c.tag}>{c.tag}</span>)}</div>}));
vi.mock('./DradisEffectControls',()=>({default:()=>null}));
const sampledAt='2026-10-03T01:00:00.000Z';
it('fails closed until group navigation is available in the actual ShipPlot consumer',()=>{
 const {rerender}=render(<ShipPlot hostile={false} aboard viewerId="aegis" requireLocalAuthority />);
 expect(screen.queryByText('DIONE')).not.toBeInTheDocument();expect(screen.queryByText('ICEBREAKER')).not.toBeInTheDocument();
 rerender(<ShipPlot hostile={false} aboard viewerId="aegis" requireLocalAuthority localNavigation={{groupId:'local',sampledAt,
  navigationRevision:1,fleetPartitionRevision:1,ships:[{shipId:'aegis',fleetGroupId:'local',coordinate:'1413'},
  {shipId:'icebreaker',fleetGroupId:'local',coordinate:'1413'}],transits:[]}} />);
 expect(screen.getByText('ICEBREAKER')).toBeInTheDocument();expect(screen.queryByText('DIONE')).not.toBeInTheDocument();
 rerender(<ShipPlot hostile={false} aboard viewerId="aegis" requireLocalAuthority />);
 expect(screen.queryByText('ICEBREAKER')).not.toBeInTheDocument();
});
// #645 N8: a role that ended (the Wolf Commander, or a member awaiting a re-role) gets no plot. The
// console DRADIS says why in plain words, not only that no local fix is available.
it('says why there are no ship positions when the member\'s role no longer serves a ship',()=>{
 const {rerender}=render(<ShipPlot hostile={false} aboard viewerId="aegis" requireLocalAuthority positionsWithheld />);
 expect(screen.getByRole('status')).toHaveTextContent('No ship positions. Your role no longer serves a ship.');
 rerender(<ShipPlot hostile={false} aboard viewerId="aegis" requireLocalAuthority />);
 expect(screen.queryByText(/Your role no longer serves a ship/)).not.toBeInTheDocument();
});
