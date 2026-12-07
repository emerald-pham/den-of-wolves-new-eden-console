// The one inert session store the browser proof bundles load in place of
// src/store/useSessionStore (#530). `read` is a JavaScript expression the
// bundle evaluates for its fixture state each time the store is read, so a
// harness may set or replace that state before or after mount. The store never
// notifies: a proof that needs a new state remounts or reloads.

/** ES module source for an inert `@/store/useSessionStore` port reading `read`. */
export function inertSessionStoreSource(read) {
  return `const readProofState=()=>(${read});` +
    'export const useSessionStore=Object.assign(select=>select(readProofState()),' +
    '{getState:()=>readProofState()??{},subscribe:()=>()=>{}});' +
    "export const selectHasLiveServerSnapshot=state=>state.connection==='live'&&state.sessionSnapshotFreshness==='server';";
}
