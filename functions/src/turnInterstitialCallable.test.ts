import { beforeEach, expect, it, vi } from 'vitest';
import { Timestamp, type Firestore, type DocumentSnapshot } from 'firebase-admin/firestore';
import { HttpsError } from 'firebase-functions/v2/https';
import { createTurnInterstitialHandler } from './turnInterstitialCallable';
import { requirePursuitEmergencyWindowAbsent } from './pursuitEmergencyWindow';
const pausedAt = '2026-10-03T01:00:00.000Z';
const original = {turn:2,teamPhaseEndsAt:'2026-10-03T01:05:00.000Z',
  openAirspaceEndsAt:'2026-10-03T01:20:00.000Z',
  airspace:{state:'restricted',tickerActive:true,pressAccess:false},
  timerPause:{reason:'turn-interstitial',window:'restricted',remainingMs:300000,pausedAt}};
let docs: Record<string,Record<string,unknown>>;let writes: Array<{path:string,data:Record<string,unknown>}>;
const request = (overrides = {},uid='u1') => ({auth:{uid},data:{sessionId:'s1',requestId:'clear1',expectedCycle:2,expectedPausedAt:pausedAt,...overrides}});
const db = {doc:(path:string)=>path,runTransaction:async(fn:(tx:unknown)=>unknown)=>fn({
  get:async(path:string)=>({exists:!!docs[path],get:(k:string)=>docs[path]?.[k]}),
  update:(path:string,data:Record<string,unknown>)=>{writes.push({path,data});docs[path]={...docs[path],...data};},
  set:(path:string,data:Record<string,unknown>)=>{writes.push({path,data});docs[path]=data;}
})} as unknown as Firestore;
const handler = createTurnInterstitialHandler({db,
  requireActiveGameplayPhase:(s:DocumentSnapshot)=>{if(s.get('phase')!=='active')throw new HttpsError('failed-precondition','Inactive');},
  serverTimestamp:()=> 'server-time',now:()=>Date.parse('2026-10-03T01:10:00.000Z')});
beforeEach(()=>{docs={'sessions/s1':{phase:'active',currentTurn:2,turnPhase:original},
  'sessions/s1/players/u1':{connected:true},'sessions/s1/players/u2':{connected:true},
  'sessions/s1/turnInterstitials/2':{cycle:2,pausedAt,status:'held'}};writes=[];});
it('commits one exact resume, one safe event and a private receipt, then replays without writes',async()=>{
  const result=await handler(request());
  expect(result.turnPhase.timerPause).toBeUndefined();
  expect(result.turnPhase.teamPhaseEndsAt).toBe('2026-10-03T01:15:00.000Z');
  expect(writes.filter(w=>w.path.includes('/events/'))).toHaveLength(1);
  const firstWrites=writes.length;
  expect(await handler(request())).toEqual(result);expect(writes).toHaveLength(firstWrites);
  expect(await handler(request({requestId:'clear2'},'u2'))).toEqual(result);
  expect(writes.filter(w=>w.path.includes('/events/'))).toHaveLength(1);
});
it('denies wrong actor before replay and conflicting fingerprints without a resume',async()=>{
  await handler(request());const prior=writes.length;
  docs['sessions/s1/players/u1']!.connected=false;
  await expect(handler(request())).rejects.toMatchObject({code:'permission-denied'});
  docs['sessions/s1/players/u1']!.connected=true;
  await expect(handler(request({},'u2'))).rejects.toMatchObject({code:'permission-denied'});
  await expect(handler(request({expectedPausedAt:'2026-10-03T01:00:01.000Z'}))).rejects.toMatchObject({code:'failed-precondition'});
  expect(writes).toHaveLength(prior);
});
it('rejects stale, malformed and unrelated holds with no writes',async()=>{
  for(const input of [{expectedCycle:3},{expectedPausedAt:'wrong'},{outcome:'resume'},{requestId:''}])
    await expect(handler(request(input))).rejects.toBeDefined();
  docs['sessions/s1']!.turnPhase={...original,timerPause:{...original.timerPause,reason:'empty-session'}};
  await expect(handler(request())).rejects.toMatchObject({code:'failed-precondition'});
  expect(writes).toHaveLength(0);
});
it('replays a cycle briefing clear receipt as the previous release (0.5.87) stored it', async () => {
  // Literals captured from release 0.5.87 running this file's harness (requestId clear1, member u1).
  const resumedPhase = {turn:2,teamPhaseEndsAt:'2026-10-03T01:15:00.000Z',openAirspaceEndsAt:'2026-10-03T01:30:00.000Z',
    airspace:{state:'restricted',tickerActive:true,pressAccess:false}};
  const cleared = {status:'cleared',cycle:2,pausedAt,turnPhase:resumedPhase};
  const storedByPrevious: Record<string,Record<string,unknown>> = {
    'sessions/s1':{phase:'active',currentTurn:2,turnPhase:resumedPhase,updatedAt:'server-time'},
    'sessions/s1/players/u1':{connected:true},'sessions/s1/players/u2':{connected:true},
    'sessions/s1/turnInterstitials/2':{cycle:2,pausedAt,status:'cleared',result:cleared,clearedAt:'2026-10-03T01:10:00.000Z'},
    'sessions/s1/commandReceipts/clear1':{fingerprint:{action:'clear-turn-interstitial',sessionId:'s1',requestId:'clear1',
      actorUid:'u1',instanceId:null,expectedRevision:2,payload:{pausedAt}},result:cleared,createdAt:'server-time'},
    'sessions/s1/events/turn-interstitial-cleared-2':{type:'timer-pause',createdAt:'server-time',action:'resumed',turn:2,
      window:'restricted',reason:'turn-interstitial'},
  };
  // A fresh clear on this branch stores the receipt, the hold's result and the event as 0.5.87 did.
  expect(await handler(request())).toEqual(cleared);
  expect(docs).toEqual(storedByPrevious);
  // 0.5.87's stored documents replay with 0.5.87's own replay reply and no write.
  docs = structuredClone(storedByPrevious); writes = [];
  expect(await handler(request())).toEqual(cleared);
  expect(writes).toEqual([]);
  expect(JSON.stringify(docs)).toBe(JSON.stringify(storedByPrevious));
});
it('marks each connected member\'s own record in the clear, so a held device reads the cleared session at once (#666)', async () => {
  // A member's session view refreshes when its own player record changes; without a mark it waits out its 5 s poll.
  const members = createTurnInterstitialHandler({db,
    requireActiveGameplayPhase:(s:DocumentSnapshot)=>{if(s.get('phase')!=='active')throw new HttpsError('failed-precondition','Inactive');},
    serverTimestamp:()=> 'server-time',now:()=>Date.parse('2026-10-03T01:10:00.000Z'),
    connectedMemberRecords:async()=>['sessions/s1/players/u1','sessions/s1/players/u2']} as unknown as Parameters<typeof createTurnInterstitialHandler>[0]);
  await members(request());
  const marks = writes.filter(w=>w.path.startsWith('sessions/s1/players/'));
  expect(marks).toEqual([
    {path:'sessions/s1/players/u1',data:{cycleBriefingCleared:{cycle:2,pausedAt}}},
    {path:'sessions/s1/players/u2',data:{cycleBriefingCleared:{cycle:2,pausedAt}}},
  ]);
  // A second member's clear of the same hold answers with the first clear and marks nobody again.
  writes = [];
  await members(request({requestId:'clear2'},'u2'));
  expect(writes).toEqual([]);
});
it('admits the caller before it reads the connected members, so a refused caller reads and locks no member record (#666 N1)', async () => {
  // The connected-members query is the clear's only collection read; it records each transaction that runs it.
  const memberQueries: unknown[] = [];
  const members = createTurnInterstitialHandler({db,
    requireActiveGameplayPhase:(s:DocumentSnapshot)=>{if(s.get('phase')!=='active')throw new HttpsError('failed-precondition','Inactive');},
    serverTimestamp:()=> 'server-time',now:()=>Date.parse('2026-10-03T01:10:00.000Z'),
    connectedMemberRecords:async(tx:unknown)=>{memberQueries.push(tx);return ['sessions/s1/players/u1','sessions/s1/players/u2'];}} as unknown as Parameters<typeof createTurnInterstitialHandler>[0]);
  const refusal = (admissionDenial:string) => ({code:'permission-denied',message:'Reconnect before clearing the cycle briefing.',
    details:{commandError:'unauthorized',admissionDenial}});
  const refused: Array<readonly [string, Record<string,unknown> | undefined, string]> = [
    ['a signed-in non-member', undefined, 'missing-player'],
    ['a kicked member', {connected:true,kickedAt:'2026-10-03T01:09:00.000Z'}, 'kicked'],
    ['a disconnected member', {connected:false}, 'disconnected'],
    ['a member with stale presence', {connected:true,lastSeenAt:'2026-10-03T00:00:00.000Z'}, 'stale-presence'],
  ];
  for (const [who, record, denial] of refused) {
    if (record) docs['sessions/s1/players/u9'] = record; else delete docs['sessions/s1/players/u9'];
    await expect(handler(request({requestId:'probe'},'u9')), who).rejects.toMatchObject(refusal(denial));
    await expect(members(request({requestId:'probe'},'u9')), who).rejects.toMatchObject(refusal(denial));
    expect(memberQueries, who).toEqual([]);
  }
  expect(writes).toEqual([]);
  expect(docs['sessions/s1/turnInterstitials/2']).toEqual({cycle:2,pausedAt,status:'held'});
  // A connected member still clears the held briefing with the same reply, reading the members once in its own transaction.
  const result = await members(request());
  expect(result).toEqual({status:'cleared',cycle:2,pausedAt,turnPhase:{turn:2,teamPhaseEndsAt:'2026-10-03T01:15:00.000Z',
    openAirspaceEndsAt:'2026-10-03T01:30:00.000Z',airspace:{state:'restricted',tickerActive:true,pressAccess:false}}});
  expect(memberQueries).toHaveLength(1);
  expect(writes.filter(w=>w.path.startsWith('sessions/s1/players/'))).toEqual([
    {path:'sessions/s1/players/u1',data:{cycleBriefingCleared:{cycle:2,pausedAt}}},
    {path:'sessions/s1/players/u2',data:{cycleBriefingCleared:{cycle:2,pausedAt}}},
  ]);
});
it('decides presence for the members read on the clock the admission uses: stale by age reads no member, fresh when read clears (#666 N1)', async () => {
  // Presence is a Firestore Timestamp in production; the lease is 45 s. The clock is faked so the members read can take time.
  vi.useFakeTimers({toFake:['Date']});
  try {
    vi.setSystemTime(Date.parse('2026-10-03T01:10:00.000Z'));
    let queryMs = 0;
    const memberQueries: unknown[] = [];
    const members = createTurnInterstitialHandler({db,
      requireActiveGameplayPhase:(s:DocumentSnapshot)=>{if(s.get('phase')!=='active')throw new HttpsError('failed-precondition','Inactive');},
      serverTimestamp:()=> 'server-time',now:()=>Date.parse('2026-10-03T01:10:00.000Z'),
      connectedMemberRecords:async(tx:unknown)=>{memberQueries.push(tx);vi.setSystemTime(Date.now()+queryMs);
        return ['sessions/s1/players/u1','sessions/s1/players/u9'];}} as unknown as Parameters<typeof createTurnInterstitialHandler>[0]);
    // Last seen 46 s ago: refused as stale before any other member's record is read.
    docs['sessions/s1/players/u9'] = {connected:true,lastSeenAt:Timestamp.fromMillis(Date.now()-46_000)};
    await expect(members(request({requestId:'probe'},'u9'))).rejects.toMatchObject({code:'permission-denied',
      message:'Reconnect before clearing the cycle briefing.',details:{commandError:'unauthorized',admissionDenial:'stale-presence'}});
    expect(memberQueries).toEqual([]);
    expect(writes).toEqual([]);
    // Last seen 44 s ago when the clear reads it; the members read then takes 2 s. The clear is admitted on the same clock and marks the members.
    vi.setSystemTime(Date.parse('2026-10-03T01:10:00.000Z'));
    docs['sessions/s1/players/u9'] = {connected:true,lastSeenAt:Timestamp.fromMillis(Date.now()-44_000)};
    queryMs = 2_000;
    const result = await members(request({},'u9'));
    expect(result.status).toBe('cleared');
    expect(result.turnPhase.teamPhaseEndsAt).toBe('2026-10-03T01:15:00.000Z');
    expect(memberQueries).toHaveLength(1);
    expect(writes.filter(w=>w.path.startsWith('sessions/s1/players/'))).toEqual([
      {path:'sessions/s1/players/u1',data:{cycleBriefingCleared:{cycle:2,pausedAt}}},
      {path:'sessions/s1/players/u9',data:{cycleBriefingCleared:{cycle:2,pausedAt}}},
    ]);
  } finally {
    vi.useRealTimers();
  }
});
it('reads the connected members only for a clear that will commit, so an admitted member refused after admission reads and locks no member record (#666)', async () => {
  // The connected-members query is the clear's only collection read; it records each transaction that runs it.
  const memberQueries: unknown[] = [];
  const members = createTurnInterstitialHandler({db,
    requireActiveGameplayPhase:(s:DocumentSnapshot)=>{if(s.get('phase')!=='active')throw new HttpsError('failed-precondition','Inactive');},
    serverTimestamp:()=> 'server-time',now:()=>Date.parse('2026-10-03T01:10:00.000Z'),
    connectedMemberRecords:async(tx:unknown)=>{memberQueries.push(tx);return ['sessions/s1/players/u1','sessions/s1/players/u2'];}} as unknown as Parameters<typeof createTurnInterstitialHandler>[0]);
  const refusal = async (pending: Promise<unknown>) => {
    try { await pending; } catch (error) {
      const e = error as {code?: unknown; message?: unknown; details?: unknown};
      return {code:e.code,message:e.message,details:e.details};
    }
    throw new Error('The clear was not refused.');
  };
  const briefingChanged = {code:'failed-precondition',message:'The cycle briefing changed.',details:{commandError:'stale-revision'}};
  // Each state leaves the named hold held, and the caller (u1) is a connected, unkicked member the receipt admits.
  const refused: Array<readonly [string, (d: typeof docs) => void, Record<string,unknown>, Record<string,unknown>]> = [
    ['a stale expectedPausedAt for the held cycle', () => {}, {expectedPausedAt:'2026-10-03T01:00:01.000Z'}, briefingChanged],
    ['a game not in play while its hold reads held', d => { d['sessions/s1']!.phase = 'debrief'; }, {},
      {code:'failed-precondition',message:'Inactive',details:undefined}],
    ['a cycle that moved on while its old hold still reads held', d => {
      d['sessions/s1']!.currentTurn = 3; d['sessions/s1']!.turnPhase = {...original,turn:3}; }, {}, briefingChanged],
    ['a missing session document', d => { delete d['sessions/s1']; }, {},
      {code:'not-found',message:'No such session.',details:undefined}],
    ['a request id bound to another member while the hold is held', d => {
      d['sessions/s1/commandReceipts/clear1'] = {fingerprint:{action:'clear-turn-interstitial',sessionId:'s1',requestId:'clear1',
        actorUid:'u2',instanceId:null,expectedRevision:2,payload:{pausedAt}},result:{status:'cleared'},createdAt:'server-time'}; }, {},
      {code:'permission-denied',message:'This cycle briefing clear request belongs to a different actor.',details:{commandError:'unauthorized'}}],
    ['a clock not paused for this briefing', d => {
      d['sessions/s1']!.turnPhase = {...original,timerPause:{...original.timerPause,reason:'empty-session'}}; }, {},
      {code:'failed-precondition',message:'Clear the current briefing before resuming the clock.',details:{commandError:'stale-revision'}}],
  ];
  const start = structuredClone(docs);
  for (const [state, arrange, overrides, expected] of refused) {
    docs = structuredClone(start); arrange(docs); const before = structuredClone(docs);
    memberQueries.length = 0; writes = [];
    // The refusal is the one the handler gave before this change, with or without the members dependency wired.
    expect.soft(await refusal(handler(request(overrides))), state).toEqual(expected);
    expect.soft(await refusal(members(request(overrides))), state).toEqual(expected);
    expect.soft(memberQueries, state).toEqual([]);
    expect.soft(writes, state).toEqual([]);
    expect.soft(docs, state).toEqual(before);
  }
  // The same member's current clear of the held briefing still reads the members once, in its own transaction, and marks them.
  docs = structuredClone(start); memberQueries.length = 0; writes = [];
  expect(await members(request())).toEqual({status:'cleared',cycle:2,pausedAt,turnPhase:{turn:2,teamPhaseEndsAt:'2026-10-03T01:15:00.000Z',
    openAirspaceEndsAt:'2026-10-03T01:30:00.000Z',airspace:{state:'restricted',tickerActive:true,pressAccess:false}}});
  expect(memberQueries).toHaveLength(1);
  expect(writes.filter(w=>w.path.startsWith('sessions/s1/players/'))).toEqual([
    {path:'sessions/s1/players/u1',data:{cycleBriefingCleared:{cycle:2,pausedAt}}},
    {path:'sessions/s1/players/u2',data:{cycleBriefingCleared:{cycle:2,pausedAt}}},
  ]);
});
it('lets every kind of admitted member clear the held briefing, marking each connected member once, and an exact retry reads no member (#666)', async () => {
  // The clear's actor row is the active-member path: any connected, unkicked member with fresh (or no) presence, whatever its role.
  vi.useFakeTimers({toFake:['Date']});
  try {
    const at = Date.parse('2026-10-03T01:10:00.000Z');
    const fresh = () => Timestamp.fromMillis(at - 5_000);
    const clearers: Array<readonly [string, Record<string,unknown>]> = [
      ['a seated player', {role:'player',connected:true,lastSeenAt:fresh()}],
      ['a legacy record with no presence', {role:'player',connected:true}],
      ['a player whose kickedAt is null', {role:'player',connected:true,lastSeenAt:fresh(),kickedAt:null}],
      ['a GM', {role:'gm',connected:true,lastSeenAt:fresh()}],
      ['an observer', {role:'observer',connected:true,lastSeenAt:fresh()}],
      ['a member awaiting a re-role', {role:'player',connected:true,lastSeenAt:fresh(),replacementRoleId:null,replacementStatus:'awaiting-re-role'}],
      ['a member mid re-role', {role:'player',connected:true,lastSeenAt:fresh(),replacementRoleId:'dione-president',replacementStatus:'pending'}],
      ['the Wolf Commander', {role:'player',connected:true,lastSeenAt:fresh(),replacementRoleId:'wolf-commander',replacementStatus:'active'}],
      ['a split-fleet member in the other part', {role:'player',connected:true,lastSeenAt:fresh(),fleetGroupId:'fleet-2'}],
      ['an escaping member', {role:'player',connected:true,lastSeenAt:fresh(),escapeState:{status:'pending'}}],
      ['a console holder', {role:'player',connected:true,lastSeenAt:fresh(),activeConsoleRoleId:'dione-president'}],
    ];
    const memberQueries: unknown[] = [];
    const members = createTurnInterstitialHandler({db,
      requireActiveGameplayPhase:(s:DocumentSnapshot)=>{if(s.get('phase')!=='active')throw new HttpsError('failed-precondition','Inactive');},
      serverTimestamp:()=> 'server-time',now:()=>at,
      connectedMemberRecords:async(tx:unknown)=>{memberQueries.push(tx);
        return Object.keys(docs).filter(p=>p.startsWith('sessions/s1/players/')&&docs[p]!.connected===true);}} as unknown as Parameters<typeof createTurnInterstitialHandler>[0]);
    const cleared = {status:'cleared',cycle:2,pausedAt,turnPhase:{turn:2,teamPhaseEndsAt:'2026-10-03T01:15:00.000Z',
      openAirspaceEndsAt:'2026-10-03T01:30:00.000Z',airspace:{state:'restricted',tickerActive:true,pressAccess:false}}};
    const start = structuredClone(docs);
    for (const [who, record] of clearers) {
      vi.setSystemTime(at);
      docs = {...structuredClone(start),'sessions/s1/players/u9':record}; writes = []; memberQueries.length = 0;
      expect.soft(await members(request({requestId:'probe'},'u9')), who).toEqual(cleared);
      expect.soft(memberQueries, who).toHaveLength(1);
      expect.soft(writes.filter(w=>w.path.startsWith('sessions/s1/players/')), who).toEqual(
        ['u1','u2','u9'].map(uid=>({path:`sessions/s1/players/${uid}`,data:{cycleBriefingCleared:{cycle:2,pausedAt}}})));
      // The same request again replays the clear: no write and no member read.
      writes = [];
      expect.soft(await members(request({requestId:'probe'},'u9')), who).toEqual(cleared);
      expect.soft(writes, who).toEqual([]);
      expect.soft(memberQueries, who).toHaveLength(1);
      // Another member's clear of the now-cleared hold answers with that clear: no write and no member read.
      expect.soft(await members(request({requestId:'second'},'u1')), who).toEqual(cleared);
      expect.soft(writes, who).toEqual([]);
      expect.soft(memberQueries, who).toHaveLength(1);
    }
  } finally {
    vi.useRealTimers();
  }
});

// #660: the active-member admission runs before the live game and pause, and an
// exact retry of a committed clear replays before them. This handler gates as the
// deployed one does: the pursuit pause, then a nonterminal session phase.
const gatedHandler = createTurnInterstitialHandler({db,
  requireActiveGameplayPhase:(s:DocumentSnapshot)=>{
    requirePursuitEmergencyWindowAbsent(s);
    if(s.get('phase')!=='active')throw new HttpsError('failed-precondition','Gameplay actions are unavailable during endgame evaluation.');
  },
  serverTimestamp:()=> 'server-time',now:()=>Date.parse('2026-10-03T01:10:00.000Z')});
const closedGame: ReadonlyArray<readonly [string, Record<string,unknown>]> = [
  ['a pursuit emergency pause', {pursuitEmergencyWindow:{type:'pursuit-emergency-window',status:'awaiting-gm-decision',cycle:2,openedAt:pausedAt}}],
  ['endgame evaluation', {phase:'failure'}],
];
it.each(closedGame)('refuses a caller who is not a connected member for that during %s (#660)', async (_label, fields) => {
  Object.assign(docs['sessions/s1']!, fields);
  docs['sessions/s1/players/u2']!.connected = false;
  for (const uid of ['u2', 'stranger'])
    await expect(gatedHandler(request({requestId:`clear-${uid}`},uid))).rejects.toMatchObject({
      code:'permission-denied', message:'Reconnect before clearing the cycle briefing.'});
  expect(writes).toHaveLength(0);
});
it.each(closedGame)('replays an exact retry of a committed clear during %s, and refuses a new one (#660)', async (_label, fields) => {
  const committed = await gatedHandler(request());
  Object.assign(docs['sessions/s1']!, fields);
  const prior = writes.length;
  await expect(gatedHandler(request())).resolves.toEqual(committed);
  await expect(gatedHandler(request({requestId:'clear2'},'u2'))).rejects.toMatchObject({code:'failed-precondition'});
  expect(writes).toHaveLength(prior);
});
