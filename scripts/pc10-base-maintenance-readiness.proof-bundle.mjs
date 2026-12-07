// esbuild options for pc10-base-maintenance-readiness.browser.test.mjs.
// scripts/proof-port-bundles.mjs bundles them without a browser so a stale port
// fails in the unit suite.
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {inertSessionStoreSource} from './proof-port-session-store.mjs';

const root=fileURLToPath(new URL('../',import.meta.url));

/** The real MaintenanceSystems behind a delayed mount, with inert store, access and command ports. */
export async function maintenanceSystemsBundle(){
  return {stdin:{resolveDir:root,loader:'tsx',contents:`
    import React,{useState} from 'react';import {createRoot} from 'react-dom/client';
    import MaintenanceSystems from './src/components/MaintenanceSystems';
    function App(){const [ready,setReady]=useState(false),[open,setOpen]=useState(false);
      window.__mountMaintenance=()=>setReady(true);
      if(!ready)return <p>Loading current original console</p>;
      return open?<MaintenanceSystems name='AEGIS' shipId='aegis' systems={[]}
        renderSystem={()=>null} rations={null}/>:<button onClick={()=>setOpen(true)}>Maintenance</button>;}
    createRoot(document.getElementById('root')).render(<App/>);
  `},bundle:true,write:false,format:'iife',platform:'browser',jsx:'automatic',alias:{'@':resolve(root,'src')},
  loader:{'.css':'empty','.png':'dataurl'},define:{'import.meta.env':JSON.stringify({MODE:'test',DEV:false})},
  plugins:[{name:'inert-maintenance-network-ports',setup(builder){
    // The panel sends through the client command module (#486), so the inert
    // ports are the action builders and the injected command client.
    builder.onResolve({filter:/^@\/(store\/useSessionStore|lib\/(maintenanceService|shipDamageService|consoleAccess|commandClientContext))$/},args=>
      ({path:args.path,namespace:'maintenance-port'}));
    // #530: the fixture's turn 1 clock is the one the server starts, startTurnPhase(1).
    builder.onLoad({filter:/.*/,namespace:'maintenance-port'},args=>({resolveDir:root,contents:
      args.path.includes('useSessionStore')?`import {startTurnPhase} from ${JSON.stringify(resolve(root,'functions/src/turnZero.ts'))};const state={session:{id:'fixture-session',currentTurn:1,phase:'active',turnPhase:startTurnPhase(1)},me:{uid:'original-eo',role:'player'},connection:'live',sessionSnapshotFreshness:'server'};${inertSessionStoreSource('state')}`:
      args.path.includes('consoleAccess')?`export const useConsoleAccess=()=>({writable:true,roleId:'executive-officer'});`:
      args.path.includes('commandClientContext')?`export const useCommandClient=()=>({async send(spec){(window.__proofCalls??=[]).push(spec.payload);return {kind:'reply',reply:{}};}});`:
      args.path.includes('maintenanceService')?`export const maintenanceAction=(shipId,action,expectedRevision)=>({callable:'runMaintenance',payload:{shipId,action,expectedRevision}}),maintenanceRollbackAction=(shipId,expectedRevision)=>({callable:'rollbackMaintenance',payload:{shipId,expectedRevision}});`:
        `export const assignShipDamageAction=shipId=>({callable:'addShipDamage',payload:{shipId}}),repairAllShipDamageAction=shipId=>({callable:'repairAllShipDamage',payload:{shipId}});`}));
  }}]};
}

export const proofBundles={MaintenanceSystems:maintenanceSystemsBundle};
