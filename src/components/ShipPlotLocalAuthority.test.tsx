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
// Review F5 (corrects my own unmerged N8 test): the compact widget gives the reason in short form, clear of
// Zoom at 320px; expanded, the full sentence.
it('says why there are no ship positions when the member\'s role no longer serves a ship',()=>{
 const {rerender}=render(<ShipPlot hostile={false} aboard viewerId="aegis" requireLocalAuthority positionsWithheld />);
 expect(screen.getByRole('status')).toHaveTextContent(/^No positions\. Your role serves no ship\.$/);
 rerender(<ShipPlot hostile={false} aboard viewerId="aegis" requireLocalAuthority positionsWithheld expanded onExpandedChange={()=>undefined} />);
 expect(screen.getByRole('status')).toHaveTextContent(/^No ship positions\. Your role no longer serves a ship\.$/);
 rerender(<ShipPlot hostile={false} aboard viewerId="aegis" requireLocalAuthority />);
 expect(screen.queryByText(/Your role/)).not.toBeInTheDocument();
});
// #645 review F2: SP-O2 lets a taxi passenger's console read the plot of the part they stand with. The
// console stays their own role's (645-SP-O2), so its DRADIS is still the console ship's, and that ship is
// not in the plot's part. It has no local fix: the DRADIS says so and why, and does not call an empty
// plot around the console ship a local plot.
it('says the console ship has no local fix when the plot is of a part that does not hold it',()=>{
 const fleet2={groupId:'fleet-2',sampledAt,navigationRevision:4,fleetPartitionRevision:1,
  ships:[{shipId:'shepherd',fleetGroupId:'fleet-2',coordinate:'1413'},{shipId:'quellon',fleetGroupId:'fleet-2',coordinate:'1413'}],
  transits:[]};
 const {rerender}=render(<ShipPlot hostile={false} aboard viewerId="aegis" requireLocalAuthority localNavigation={fleet2} />);
 expect(screen.getByRole('status')).toHaveTextContent(/^No local fix\. The AEGIS is not in your part of the fleet\.$/);
 expect(screen.queryByText('DRADIS // LOCAL PLOT')).not.toBeInTheDocument();
 expect(screen.queryByText('SHEPHERD')).not.toBeInTheDocument();
 rerender(<ShipPlot hostile={false} aboard viewerId="aegis" requireLocalAuthority localNavigation={fleet2} expanded onExpandedChange={()=>undefined} />);
 expect(screen.getByRole('status')).toHaveTextContent(/^Local fix unavailable\. The AEGIS is not in your part of the fleet\.$/);
 expect(screen.queryByText('DRADIS // ORIENTATION LOCKED')).not.toBeInTheDocument();
 expect(screen.queryByText('GALACTIC COORDINATES')).not.toBeInTheDocument();
 rerender(<ShipPlot hostile={false} aboard viewerId="shepherd" requireLocalAuthority localNavigation={fleet2} />);
 expect(screen.getByText('DRADIS // LOCAL PLOT')).toBeInTheDocument();
 expect(screen.queryByText(/not in your part/)).not.toBeInTheDocument();
 expect(screen.getByText('QUELLON')).toBeInTheDocument();
});
// Review F2-NAME: the reason names the console's own ship, not the AEGIS by default.
it('names the console\'s own ship when a Dione console reads a part without the Dione',()=>{
 const fleet2={groupId:'fleet-2',sampledAt,navigationRevision:4,fleetPartitionRevision:1,
  ships:[{shipId:'shepherd',fleetGroupId:'fleet-2',coordinate:'1413'}],transits:[]};
 render(<ShipPlot hostile={false} aboard viewerId="dione" requireLocalAuthority localNavigation={fleet2} />);
 expect(screen.getByRole('status')).toHaveTextContent(/^No local fix\. The Dione is not in your part of the fleet\.$/);
 expect(screen.queryByText(/AEGIS/)).not.toBeInTheDocument();
});
