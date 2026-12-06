// esbuild options for pc10-base-maintenance-readiness.browser.test.mjs.
// scripts/proof-port-bundles.mjs bundles them without a browser so a stale port
// fails in the unit suite.
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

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
    builder.onLoad({filter:/.*/,namespace:'maintenance-port'},args=>({contents:
      args.path.includes('useSessionStore')?`const now=Date.now();const state={session:{id:'fixture-session',currentTurn:1,phase:'active',turnPhase:{turn:1,teamPhaseEndsAt:new Date(now+600000).toISOString(),openAirspaceEndsAt:new Date(now+1200000).toISOString(),airspace:{state:'restricted',tickerActive:true,pressAccess:false}}},me:{uid:'original-eo',role:'player'},connection:'live',sessionSnapshotFreshness:'server'};export const useSessionStore=Object.assign(selector=>selector(state),{getState:()=>state,subscribe:()=>()=>{}});export const selectHasLiveServerSnapshot=state=>state.connection==='live'&&state.sessionSnapshotFreshness==='server';`:
      args.path.includes('consoleAccess')?`export const useConsoleAccess=()=>({writable:true,roleId:'executive-officer'});`:
      args.path.includes('commandClientContext')?`export const useCommandClient=()=>({async send(spec){(window.__proofCalls??=[]).push(spec.payload);return {kind:'reply',reply:{}};}});`:
      args.path.includes('maintenanceService')?`export const maintenanceAction=(shipId,action,expectedRevision)=>({callable:'runMaintenance',payload:{shipId,action,expectedRevision}}),maintenanceRollbackAction=(shipId,expectedRevision)=>({callable:'rollbackMaintenance',payload:{shipId,expectedRevision}});`:
        `export const assignShipDamageAction=shipId=>({callable:'addShipDamage',payload:{shipId}}),repairAllShipDamageAction=shipId=>({callable:'repairAllShipDamage',payload:{shipId}});`}));
  }}]};
}

export const proofBundles={MaintenanceSystems:maintenanceSystemsBundle};
