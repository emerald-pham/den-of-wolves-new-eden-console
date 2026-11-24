import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runInNewContext } from 'node:vm';
import test from 'node:test';
import ts from 'typescript';
import { build, stop } from 'esbuild';
import { chromium } from 'playwright';
import { withProofBrowserCleanup } from './proof-tooling-browser-lifecycle.mjs';
import { electionChoice as choice, gmNavigationBundle, secretBallotsBundle } from './pc10-election-gm-navigation.proof-bundle.mjs';
import { validateElectionPlan, validateElectionActionCycle } from './pc10-politics-press-proof.mjs';
import { assertGmInstanceFence, blockedSourceBranch, enterPreparedRoleStation } from './pc10-political-crisis-arrest-proof-contracts.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
async function fixtureScript() {
  const compiled = await build(await gmNavigationBundle());
  return compiled.outputFiles[0].text;
}

const original = { hasAuth: true, sameActor: true, playerRole: 'gm', gmInstanceOwned: true,
  sessionId: 'fixture-session', uidHash: 'fixture-original-gm', instanceId: 'fixture-instance',
  cycle: 1, phase: 'active', turnStatePhase: 'team', connection: 'live', freshness: 'server', documentTimeOrigin: 1,
  fullGameDemo: { status: 'active', progression: 'manual' } };
for (const {action, staleVoters = false} of [{action:'configureElection'},{action:'resolveElection'},
  {action:'configureElection',staleVoters:true}]) test(staleVoters
  ? 'election policy re-enters both original voters before selecting the current eligible electorate'
  : `${action} checks the source form after returning the original GM`, async () => {
  const script = await fixtureScript();
  const source = await readFile(new URL('./pc10-politics-press-proof.mjs', import.meta.url), 'utf8');
  const tree = ts.createSourceFile('politics.mjs', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  const names = new Set(['required', 'missingChoice', 'demandButton', 'configureElection', 'resolveElection', 'currentElectionGmBlockers', 'electionGmRegion']);
  const functions = tree.statements.filter(node => ts.isFunctionDeclaration(node) && names.has(node.name?.text))
    .map(node => node.getText(tree)).join('\n');
  await withProofBrowserCleanup(async resources => {
    resources.browserServer = await chromium.launchServer({ headless: true });
    resources.browser = await chromium.connect(resources.browserServer.wsEndpoint());
    resources.context = await resources.browser.newContext();
    await resources.context.route('**/*', route => route.request().isNavigationRequest() &&
      new URL(route.request().url()).hostname === 'pc10-election.invalid'
      ? route.fulfill({ contentType: 'text/html', body: '<div id="root"></div>' }) : route.abort());
    const page = await resources.context.newPage(); page.setDefaultTimeout(750);
    await page.goto('http://pc10-election.invalid/#/ships/aegis/observer');
    await page.evaluate(stale => {
      window.__policies = []; window.__freshVoters = stale ? [] : ['voter-a','voter-b'];
      window.__voterEntries = [];
    },staleVoters);
    const css = await readFile(resolve(root, 'src/index.css'), 'utf8');
    await page.addStyleTag({ content: ['ship-console', 'session-mode'].map(name =>
      css.match(new RegExp(`\\.${name}__back::before\\s*\\{[^}]*\\}`))?.[0] ?? '').join('\n') });
    await page.addScriptTag({ content: script });
    await page.getByRole('link', { name: /Change role/ }).waitFor();
    const consume = runInNewContext(`(()=>{${functions};return ${action};})()`, {
      assert, URL, validateElectionPlan, validateElectionActionCycle, assertGmInstanceFence, blockedSourceBranch,
      actorRosterUids: async () => [{ roleId: 'dione-president', uid: 'voter-a' }, { roleId: 'dione-captain', uid: 'voter-b' }],
      enterSelectedRole: async (_context, roleId) => {
        assert.ok(choice.voterRoleIds.includes(roleId));
        const uid=roleId==='dione-president'?'voter-a':'voter-b';
        const current={...original,playerRole:'player',uidHash:uid,profileRoleId:roleId,
          assignedRoleId:roleId,activeConsoleRoleId:roleId,briefMatchesActor:true,briefRoleId:roleId};
        // Exercise the real helper and its actor/current return contract. Only
        // its navigation/presence IO is controlled; no gameplay is claimed.
        const link={click:async()=>{},waitFor:async()=>{}};
        const stationCrew={
          page:{
            getByLabel:()=>({selectOption:async selected=>{
              assert.equal(selected,roleId);
              await page.evaluate(({roleId,uid})=>{
                window.__voterEntries.push(roleId);
                if(!window.__freshVoters.includes(uid))window.__freshVoters.push(uid);
              },{roleId,uid});
            }}),
            waitForURL:async predicate=>assert.ok(predicate(new URL(
              `http://pc10-election.invalid/?demoActor=${original.sessionId}~${roleId}`))),
            getByRole:()=>link,
            locator:()=>({...link,getByRole:()=>link}),
          },
          until:async(_label,predicate)=>{assert.ok(predicate(current));return current;},
        };
        return enterPreparedRoleStation({crew:stationCrew,initial:{sessionId:original.sessionId},
          roster:[{roleId,uidHash:uid}],roleId});
      },
      observedMutation: async input => {
        assert.equal(input.endpoint, 'configurePresidentialElection');
        await input.executeUi();
        await page.waitForFunction(()=>window.__policyAttempted===true);
        return { accepted: false, boundary: 'inert-rendered-consumer' };
      },
    });
    const current = { ...original, turnStatePhase: action === 'configureElection' ? 'team' : 'coordination' };
    const result = await consume({ gm: { page, observe: async () => ({ ...current }) },
      crew: { page }, initial: { sessionId: original.sessionId }, started: original,
      roster: [{ roleId: 'dione-president', displayName: 'President' },
        { roleId: 'dione-captain', displayName: 'Captain' }] }, action === 'configureElection' ? choice : { election: choice }, {});
    assert.equal(result.accepted, false, 'An inert UI fixture earns no gameplay credit.');
    assert.equal(new URL(page.url()).hash, '#/gm');
    const policies = await page.evaluate(() => window.__policies);
    assert.equal(policies.length, action === 'configureElection' ? 1 : 0);
    if (action === 'configureElection') assert.deepEqual(policies[0], { ...choice.policy, eligibleVoterUids: ['voter-a', 'voter-b'] });
    else assert.deepEqual(Array.from(result.blockerCodes), ['source-control-not-mounted']);
    if(staleVoters)assert.deepEqual(await page.evaluate(()=>window.__voterEntries),choice.voterRoleIds);
  }, { stopBuild: stop });
});

test('secret ballots wait for each original voter’s normal Election route and real workspace', async () => {
  const compiled = await build(await secretBallotsBundle());
  const source = await readFile(new URL('./pc10-politics-press-proof.mjs', import.meta.url), 'utf8');
  const tree = ts.createSourceFile('politics.mjs', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  const names = new Set(['required','missingChoice','demandButton','castSecretBallots','selectVoterActor','currentElectionGmBlockers']);
  const functions = tree.statements.filter(node => ts.isFunctionDeclaration(node) && names.has(node.name?.text))
    .map(node => node.getText(tree)).join('\n');
  await withProofBrowserCleanup(async resources => {
    resources.browserServer = await chromium.launchServer({ headless: true });
    resources.browser = await chromium.connect(resources.browserServer.wsEndpoint());
    resources.context = await resources.browser.newContext();
    await resources.context.route('**/*', route => route.request().isNavigationRequest() &&
      new URL(route.request().url()).hostname === 'pc10-election.invalid'
      ? route.fulfill({ contentType: 'text/html', body: '<div id="root"></div>' }) : route.abort());
    const page = await resources.context.newPage();page.setDefaultTimeout(750);
    await page.goto('http://pc10-election.invalid/#/console');
    await page.addScriptTag({content:compiled.outputFiles[0].text});
    await page.getByLabel('Current actor',{exact:true}).waitFor();
    const roster=[{roleId:'dione-president',uidHash:'fixture-president',displayName:'President'},
      {roleId:'dione-captain',uidHash:'fixture-captain',displayName:'Captain'}];
    const consume=runInNewContext(`(()=>{${functions};return castSecretBallots;})()`,{
      assert,URL,validateElectionPlan,validateElectionActionCycle,assertGmInstanceFence,blockedSourceBranch,
      observedMutation:async input=>{assert.equal(input.endpoint,'castPresidentialBallot');
        await input.executeUi();return {accepted:false,boundary:'inert-rendered-consumer'};},
    });
    const result=await consume({initial:{sessionId:original.sessionId},started:original,roster,
      gm:{observe:async()=>({...original})},crew:{page,until:async(_label,predicate)=>{
        const roleId=await page.evaluate(()=>window.__voterRole),actor=roster.find(row=>row.roleId===roleId);
        const current={...original,playerRole:'player',sameActor:true,uidHash:actor.uidHash,profileRoleId:roleId};
        assert.ok(predicate(current));return current;
      }}},{...choice,ballotsByRole:{'dione-president':{presidentCandidateRoleId:'dione-president'},
        'dione-captain':{presidentCandidateRoleId:'dione-president'}}},{});
    assert.equal(result.length,2);
    assert.ok(result.every(receipt=>receipt.accepted===false),'Inert ports earn no gameplay credit.');
    assert.deepEqual(await page.evaluate(()=>window.__ballots),roster.map(actor=>({roleId:actor.roleId,
      presidentCandidateId:'candidate-president'})));
    assert.equal(new URL(page.url()).hash,'#/election');
  },{stopBuild:stop});
});
