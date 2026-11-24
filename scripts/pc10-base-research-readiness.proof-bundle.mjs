// esbuild options for pc10-base-research-readiness.browser.test.mjs.
// scripts/proof-port-bundles.mjs bundles them without a browser so a stale port
// fails in the unit suite.
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

const root=fileURLToPath(new URL('../',import.meta.url));

/** The real AssignedShuttlecraft behind a delayed mount, with an inert store port. */
export async function assignedShuttlecraftBundle(){
  return {stdin:{resolveDir:root,loader:'tsx',contents:`
    import React,{useState} from 'react';import {createRoot} from 'react-dom/client';
    import {BrowserRouter} from 'react-router-dom';import AssignedShuttlecraft from './src/components/AssignedShuttlecraft';
    function App(){const [ready,setReady]=useState(false);window.__mountScientist=()=>setReady(true);
      return ready?<AssignedShuttlecraft roleId='shepherd-scientist'/>:<p>Loading original Scientist workspace</p>;}
    createRoot(document.getElementById('root')).render(<BrowserRouter><App/></BrowserRouter>);
  `},bundle:true,write:false,format:'iife',platform:'browser',jsx:'automatic',alias:{'@':resolve(root,'src')},
  loader:{'.png':'dataurl'},plugins:[{name:'inert-store-port',setup(builder){
    builder.onResolve({filter:/^@\/store\/useSessionStore$/},()=>({path:'store',namespace:'inert-store'}));
    builder.onLoad({filter:/.*/,namespace:'inert-store'},()=>({contents:
      `export const useSessionStore=selector=>selector({session:{id:'fixture-session',shuttleControl:{}},me:{uid:'original-scientist'}});`}));
  }}]};
}

export const proofBundles={AssignedShuttlecraft:assignedShuttlecraftBundle};
