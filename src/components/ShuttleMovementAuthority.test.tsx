import {act, fireEvent, render as renderView, screen, within} from '@testing-library/react';
import type {ReactElement} from 'react';
import {beforeEach, expect, it, vi} from 'vitest';
import ShuttleControl from './ShuttleControl';
import {useSessionStore} from '@/store/useSessionStore';
import {createCommandClient} from '@/lib/commandClient';
import {CommandClientContext} from '@/lib/commandClientContext';
import {createInMemoryCommandTransport, type InMemoryCommandTransport} from '@/lib/inMemoryCommandTransport';
let transport: InMemoryCommandTransport;
const render = (ui: ReactElement) => renderView(
 <CommandClientContext.Provider value={createCommandClient(transport)}>{ui}</CommandClientContext.Provider>);
const subscribeDeparture = vi.hoisted(() => vi.fn());
vi.mock('@/lib/firestore', () => ({
 subscribeConnectedPlayers: () => () => undefined,
 subscribeShuttleDeparture: subscribeDeparture,
}));
const control={shuttleId:'starlight',ownerRoleId:'wing-commander',ownerUid:'wing',holderUid:'wing',revision:0};
beforeEach(() => {
 subscribeDeparture.mockReset().mockImplementation((_session: unknown, _craft: unknown, onValue: (v: null) => void) => {onValue(null);return () => undefined;});
 transport=createInMemoryCommandTransport((_callable,payload) => ({status:'requested',...payload}));const now=Date.now(),stamp=new Date(now).toISOString();
 useSessionStore.getState().setIdentity({id:'local-flight',name:'Local flight',joinCode:'0000',phase:'active',currentTurn:2,
  ownerUid:'wing',createdAt:stamp,updatedAt:stamp,activeVesselIds:['aegis','icebreaker'],
  playerDiscovery:{groupId:'fleet-1',revision:1,fleetGroupVesselIds:['aegis','icebreaker'],currentCoordinate:'0000',
   knownCoordinates:['0000'],knownSystems:{},pursuitDistance:0,navigationLogs:[]},
  shuttleControl:{starlight:control},shuttleDockings:[{shuttleId:'starlight',shipId:'aegis',dockedAt:stamp}],
  turnPhase:{turn:2,teamPhaseEndsAt:new Date(now-1000).toISOString(),openAirspaceEndsAt:new Date(now+900000).toISOString(),
   airspace:{state:'lifted',tickerActive:true,pressAccess:true}}},
 {uid:'wing',sessionId:'local-flight',displayName:'Wing Commander',role:'player',assignedRoleId:'wing-commander',
  activeConsoleRoleId:'wing-commander',seatId:'wing-commander',fleetGroupId:'fleet-1',joinedAt:stamp});
 useSessionStore.getState().setConnection('live');useSessionStore.getState().setSessionSnapshotFreshness('server');
});
it('rebinds a route listener denied before the flight existed after the holder commits its departure', async () => {
 const stopOld=vi.fn();
 subscribeDeparture.mockReset()
  .mockImplementationOnce((_session: unknown, _craft: unknown, onValue: (v: null) => void) => {onValue(null);return stopOld;})
  .mockImplementation((_session: unknown, _craft: unknown, onValue: (v: unknown) => void) => {
   onValue({status:'requested',requestId:'new-flight',shuttleId:'starlight',holderUid:'wing',fleetGroupId:'fleet-1',
    originShipId:'aegis',destinationShipId:'icebreaker',cycle:2,controlRevision:0,requestedAt:new Date().toISOString()});
   return vi.fn();
  });
 render(<ShuttleControl control={control} />);
 const panel=screen.getByRole('region',{name:'Shuttle departure'});
 fireEvent.change(within(panel).getByRole('combobox'),{target:{value:'icebreaker'}});
 fireEvent.click(within(panel).getByRole('button',{name:'Request departure'}));
 expect(await within(panel).findByRole('button',{name:'Begin transit'})).toBeEnabled();
 expect(transport.calls).toEqual([{callable:'requestShuttleDeparture',payload:{sessionId:'local-flight',
  requestId:expect.any(String),shuttleId:'starlight',destinationShipId:'icebreaker',expectedControlRevision:0,expectedCycle:2}}]);
 expect(subscribeDeparture).toHaveBeenCalledTimes(2);
 expect(stopOld).toHaveBeenCalledTimes(1);
});
it('withdraws a selected cached route and restores it only from current server clearance', () => {
 render(<ShuttleControl control={control} />);
 const panel=screen.getByRole('region',{name:'Shuttle departure'});
 const destination=within(panel).getByRole('combobox');
 fireEvent.change(destination,{target:{value:'icebreaker'}});
 const button=within(panel).getByRole('button',{name:'Request departure'});
 expect(button).toBeEnabled();
 act(() => useSessionStore.getState().setSessionSnapshotFreshness('cache'));
 expect(button).toBeDisabled();expect(destination).toBeDisabled();
 fireEvent.click(button);expect(transport.calls).toEqual([]);
 expect(screen.getByRole('status',{name:'Current airspace clearance'})).toHaveTextContent('Reconnect');
 const current=useSessionStore.getState().session!;
 act(() => {useSessionStore.getState().setSession({...current,turnPhase:{...current.turnPhase!,airspace:{state:'restricted',tickerActive:true,pressAccess:false}}});
  useSessionStore.getState().setSessionSnapshotFreshness('server');});
 expect(button).toBeDisabled();expect(destination).toBeDisabled();
 expect(screen.getByRole('status',{name:'Current airspace clearance'})).toHaveTextContent('Airspace restricted');
 act(() => useSessionStore.getState().setSession(current));
 expect(button).toBeEnabled();expect(screen.getByRole('status',{name:'Current airspace clearance'})).toHaveTextContent('Airspace open');
});
it('keeps a mission-committed craft docked under otherwise open current airspace', () => {
 const current=useSessionStore.getState().session!;
 useSessionStore.getState().setSession({...current,playerDiscovery:{...current.playerDiscovery!,missionCommittedCraftIds:['starlight']}});
 render(<ShuttleControl control={control} />);
 const panel=screen.getByRole('region',{name:'Shuttle departure'});
 expect(within(panel).getByRole('combobox')).toBeDisabled();
 expect(screen.getByRole('status',{name:'Current airspace clearance'})).toHaveTextContent('committed to an away mission');
});

it('shows a consumed service recharge without inventing a withheld host or console name', () => {
 const current=useSessionStore.getState().session!,service={...control,shuttleId:'wobbly',ownerRoleId:'quellon-engineer'};
 useSessionStore.getState().setSession({...current,shuttleControl:{wobbly:service},
  shuttleDockings:[{shuttleId:'wobbly',shipId:'aegis',dockedAt:'now'}],
  serviceShuttleRecharges:{wobbly:{cycle:2,revision:1,redacted:true}}});
 render(<ShuttleControl control={service} />);
 const panel=screen.getByRole('region',{name:'Service shuttle recharge'});
 expect(within(panel).getByText('Recharge already used this cycle.')).toBeVisible();
 expect(within(panel).getByRole('combobox')).toBeDisabled();
 expect(panel).not.toHaveTextContent('Recharged undefined');
});

// #645 (0.6.1): a recharge already used this cycle names the host console by its printed name, never its id.
it('names the recharged host console by its printed name', () => {
 const current=useSessionStore.getState().session!,service={...control,shuttleId:'wobbly',ownerRoleId:'quellon-engineer'};
 useSessionStore.getState().setSession({...current,shuttleControl:{wobbly:service},
  shuttleDockings:[{shuttleId:'wobbly',shipId:'aegis',dockedAt:'now'}],
  serviceShuttleRecharges:{wobbly:{cycle:2,revision:1,hostShipId:'aegis',consoleId:'jump-drive'}}});
 render(<ShuttleControl control={service} />);
 const panel=screen.getByRole('region',{name:'Service shuttle recharge'});
 expect(within(panel).getByText('Recharged Jump Drive on AEGIS this cycle.')).toBeVisible();
 expect(panel).not.toHaveTextContent('jump-drive');
});
