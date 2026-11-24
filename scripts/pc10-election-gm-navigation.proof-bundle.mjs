// esbuild options for pc10-election-gm-navigation.browser.test.mjs.
// scripts/proof-port-bundles.mjs bundles them without a browser so a stale port
// fails in the unit suite.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/** The one source JSX element in `path` that `matches` accepts, exactly as written. */
async function sourceJsx(path, matches) {
  const source = await readFile(resolve(root, path), 'utf8');
  const tree = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const found = [];
  function visit(node) {
    if (ts.isJsxElement(node) && matches(node.getText(tree))) found.push(node.getText(tree));
    ts.forEachChild(node, visit);
  }
  visit(tree);
  assert.equal(found.length, 1, `Use the exact current source JSX from ${path}.`);
  return found[0];
}

/** The election choice the fixtures render and the harness asserts. */
export const electionChoice = { voterRoleIds: ['dione-president', 'dione-captain'], policy: {
  votingSystem: 'plurality', populationWeighting: 'equal', vicePresidentEnabled: false,
  campaigning: 'prohibited', supplyUse: 'prohibited', tieRule: 'current-office-remains',
  openCycle: 1, closeCycle: 1, campaignInstructions: 'No campaigning or supplies.' } };

/** The source GM navigation links and election module, with inert store and election service ports. */
export async function gmNavigationBundle() {
  const [observerBack, fleetBack, gmLink, election] = await Promise.all([
    sourceJsx('src/routes/ShipConsole.tsx', text => text.startsWith('<Link\n') &&
      text.includes('className="ship-console__back cic-text-button"')),
    sourceJsx('src/routes/ShipRoleSelect.tsx', text => text.startsWith('<Link ') &&
      text.includes('className="session-mode__back cic-text-button"') && text.includes('Back to fleet')),
    sourceJsx('src/routes/SessionMode.tsx', text => text.startsWith('<Link\n') && text.includes('aria-label="GM Console"')),
    sourceJsx('src/routes/GmConsole.tsx', text => text.startsWith(
      '<section className="gm-console__module gm-crisis cic-frame" aria-label="Election procedure and outcome">')),
  ]);
  return { stdin: { resolveDir: root, loader: 'tsx', contents: `
    import React from 'react';
    import {createRoot} from 'react-dom/client';
    import {HashRouter,Routes,Route,Link} from 'react-router-dom';
    import {PresidentialElectionWorkspaceView} from './src/components/PresidentialElectionWorkspace';
    import {normalizeElectionPolicy} from './functions/src/presidentialElection';
    const ship={id:'aegis'}, roleId=null, observer=true, isGm=true, consoleRole=null;
    const me={uid:'fixture-gm',role:'gm',sessionId:'fixture-session'};
    const session={id:'fixture-session',currentTurn:1,presidentialElection:null};
    const local={uid:me.uid,sessionId:session.id};
    const connection='live',sessionSnapshotFreshness='server';
    const electionVoters=[{uid:'voter-a',displayName:'President'},{uid:'voter-b',displayName:'Captain'}];
    const configurePresidentialElection=async policy=>{
      window.__policyAttempted=true;
      const voters=window.__freshVoters.map(uid=>({uid,shipId:'dione'}));
      if(!normalizeElectionPolicy(policy,voters,1))throw Error('Choose eligible active players and a complete bounded election procedure.');
      window.__policies.push(policy);
    };
    const castPresidentialBallot=async()=>{},resolvePresidentialElection=async()=>{};
    createRoot(document.getElementById('root')).render(<HashRouter><Routes>
      <Route path='/ships/aegis/observer' element={<main className='ship-console'>${observerBack}</main>}/>
      <Route path='/ships/aegis/roles' element={<main className='ship-role-select'>${fleetBack}</main>}/>
      <Route path='/console' element={<main className='fleet-roster'>${gmLink}</main>}/>
      <Route path='/gm' element={<main className='gm-console'>${election}</main>}/>
    </Routes></HashRouter>);
  ` }, bundle: true, write: false, format: 'iife', platform: 'browser', jsx: 'automatic',
  alias: { '@': resolve(root, 'src') }, plugins: [{ name: 'inert-election-network-ports', setup(builder) {
    builder.onResolve({ filter: /^@\/(store\/useSessionStore|lib\/presidentialElectionService)$/ }, args =>
      ({ path: args.path, namespace: 'election-port' }));
    builder.onLoad({ filter: /.*/, namespace: 'election-port' }, args => ({ contents:
      args.path.includes('useSessionStore') ? 'export const useSessionStore=()=>{throw Error("Unused container port");},selectHasLiveServerSnapshot=()=>{throw Error("Unused container port");};' :
        'export const castPresidentialBallot=()=>{},configurePresidentialElection=()=>{},resolvePresidentialElection=()=>{};' }));
  } }] };
}

/** The source header and Election route around the real workspace view, with inert ports. */
export async function secretBallotsBundle() {
  const header = await sourceJsx('src/components/AppHeader.tsx', text =>
    text.startsWith('<button className="cic-text-button"') && text.includes("navigate('/election')"));
  const workspace = await sourceJsx('src/routes/ElectionWorkspace.tsx', text =>
    text.startsWith('<main className="election-office">'));
  return { stdin: { resolveDir: root, loader: 'tsx', contents: `
    import React,{useState} from 'react';
    import {createRoot} from 'react-dom/client';
    import {HashRouter,Routes,Route,Link,useNavigate} from 'react-router-dom';
    import {PresidentialElectionWorkspaceView} from './src/components/PresidentialElectionWorkspace';
    const policy=${JSON.stringify(electionChoice.policy)};
    const roles=['dione-president','dione-captain'];
    window.__voterRole=null;window.__ballots=[];
    function PresidentialElectionWorkspace(){return <PresidentialElectionWorkspaceView
      projection={{type:'presidential-election',revision:1,state:'open',policy,candidates:[
        {id:'candidate-president',displayName:'President'},{id:'candidate-captain',displayName:'Captain'}]}}
      live currentUserUid={window.__voterRole} isFacilitator={false} currentCycle={1} ballotSubmitted={false}
      onConfigurePolicy={async()=>{}} onResolveElection={async()=>{}}
      onCastBallot={async ballot=>{window.__ballots.push({roleId:window.__voterRole,...ballot});}}/>;}
    function App(){const navigate=useNavigate(),[headerReady,setHeaderReady]=useState(false);
      return <><select aria-label='Current actor' defaultValue='' onChange={event=>{
        window.__voterRole=event.target.value;
        const url=new URL(location.href);url.searchParams.set('demoActor','fixture-session~'+event.target.value);
        history.replaceState(history.state,'',url);navigate('/console');setHeaderReady(false);
        setTimeout(()=>setHeaderReady(true),100);
      }}><option value=''>Controller</option>{roles.map(role=><option key={role}>{role}</option>)}</select>
      <header>{headerReady&&${header}}</header><Routes>
        <Route path='/console' element={<main>Current original voter</main>}/>
        <Route path='/election' element={${workspace}}/>
      </Routes></>;}
    createRoot(document.getElementById('root')).render(<HashRouter><App/></HashRouter>);
  ` }, bundle: true, write: false, format: 'iife', platform: 'browser', jsx: 'automatic',
  alias: { '@': resolve(root, 'src') }, plugins: [{ name: 'inert-election-ballot-ports', setup(builder) {
    builder.onResolve({ filter: /^@\/(store\/useSessionStore|lib\/presidentialElectionService)$/ }, args =>
      ({ path: args.path, namespace: 'ballot-port' }));
    builder.onLoad({ filter: /.*/, namespace: 'ballot-port' }, args => ({ contents:
      args.path.includes('useSessionStore') ? 'export const useSessionStore=()=>{throw Error("Unused container port");},selectHasLiveServerSnapshot=()=>{throw Error("Unused container port");};' :
        'export const castPresidentialBallot=()=>{},configurePresidentialElection=()=>{},resolvePresidentialElection=()=>{};' }));
  } }] };
}

export const proofBundles = {
  'GM navigation and election module': gmNavigationBundle,
  'secret ballot Election route': secretBallotsBundle,
};
