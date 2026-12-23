import assert from 'node:assert/strict';
import test from 'node:test';
import { coverageFor, isMeasured, parseCursor, parseInclude, selected, seriesKey, toExportRow, type RevisionRow } from './pulse-export.ts';

const rev = (o: Partial<RevisionRow>): RevisionRow => ({
  revision_id: 1, entity: 'signal', row_id: '00000000-0000-0000-0000-000000000001', op: 'insert',
  observed_on: '2026-12-08', source: 'adzuna', signal_type: 'demand', category: 'aggregate',
  raw_value: '412', normalized_value: '61.00', metadata: {}, recorded_at: '2026-12-08T06:02:00Z', ...o,
});

test('measured rows go out by default; holds, context and unpromoted trials do not', () => {
  const none = parseInclude(null);
  assert.equal(selected(rev({}), none), true);
  assert.equal(selected(rev({ source: 'trial_wikipedia', signal_type: 'candidate' }), none), true, 'a promoted composite input is measured');
  assert.equal(selected(rev({ source: 'guard_held', signal_type: 'candidate' }), none), false);
  assert.equal(selected(rev({ source: 'trial_google_jobs', signal_type: 'candidate' }), none), false);
  assert.equal(selected(rev({ source: 'sec_exec_transitions', signal_type: 'context' }), none), false);
  assert.equal(selected(rev({ source: 'guard_held', signal_type: 'candidate' }), parseInclude('candidate')), true);
  assert.equal(selected(rev({ source: 'trial_google_jobs', signal_type: 'candidate' }), parseInclude('trial')), true);
});

test('a delete always goes out, so a consumer never keeps a withdrawn value', () => {
  assert.equal(selected(rev({ op: 'delete', source: 'guard_held', signal_type: 'candidate' }), parseInclude(null)), true);
});

test('an export row carries units, method, geography and depth provenance', () => {
  const score=toExportRow(rev({entity:'fwi_score',metadata:{unclassified_note:'internal',carried:true}}))
  assert.equal('unclassified_note' in score.provenance,false)
  assert.equal(score.provenance.carried,true)
  const row = toExportRow(rev({ source: 'serpapi_jobs', category: 'cfo', raw_value: 10,
    metadata: { provider: 'dataforseo', requested_depth: 10, returned_count: 10, at_cap: true, truncated: true, geography: 'US', sample_titles: ['x'] } }));
  assert.equal(row.value.raw, 10);
  assert.equal(row.value.raw_unit, 'job_listings');
  assert.equal(row.value.normalized_unit, 'index_0_100');
  assert.equal(row.method, 'dataforseo-google-jobs');
  assert.equal(row.geography, 'US');
  assert.equal(row.provenance.at_cap, true);
  assert.equal('sample_titles' in row.provenance, false, 'free text stays in Pulse');
  assert.equal(row.series_key, 'pulse.serpapi_jobs.demand');
  assert.match(row.series_key, /^[a-z0-9][a-z0-9._:-]{2,119}$/);
});

test('the composite score exports as one series', () => {
  const row = toExportRow(rev({ entity: 'fwi_score', source: 'fwi', signal_type: 'composite', category: 'overall', raw_value: null, normalized_value: 57.3 }));
  assert.equal(row.series_key, 'pulse.fwi.overall');
  assert.equal(row.value.normalized, 57.3);
  assert.equal(isMeasured(row), true);
  assert.equal(seriesKey({ entity: 'signal', source: 'bls_incorporated', signal_type: 'supply' }), 'pulse.bls_incorporated.supply');
});

test('cursor parsing refuses junk and caps the page', () => {
  assert.deepEqual(parseCursor(null, null), { after: 0, limit: 500 });
  assert.deepEqual(parseCursor('41', '5000'), { after: 41, limit: 1000 });
  assert.ok('error' in parseCursor('-1', null));
  assert.ok('error' in parseCursor('abc', null));
  assert.ok('error' in parseCursor('1', '0'));
});

const cov = (o: Partial<Parameters<typeof coverageFor>[0]>) => coverageFor({
  source: 'adzuna', today: '2026-12-08', firstObserved: '2026-11-08', lastObserved: '2026-12-08', lastRevisionId: 90,
  lastRecordedAt: '2026-12-08T06:02:00Z', health: { status: 'healthy', last_checked: '2026-12-08T06:02:00Z', last_success: '2026-12-08T06:02:00Z' },
  checkpoint: 90, pendingRevisions: 0, refusedInLastReceipt: false, covered: true, ...o,
});

test('coverage tells the five failure states apart', () => {
  assert.equal(cov({}).state, 'delivered');
  // A reading older than the revision log was never exported, whatever the checkpoint says.
  const pre = cov({ lastRevisionId: null, checkpoint: 0, pendingRevisions: 0 });
  assert.equal(pre.state, 'not_exported');
  assert.match(pre.reason, /predates the revision log/);
  assert.equal(cov({ lastObserved: null, firstObserved: null, lastRevisionId: null }).state, 'no_evidence');
  assert.equal(cov({ lastObserved: '2026-12-01' }).state, 'too_stale');
  assert.equal(cov({ lastObserved: '2026-12-07', health: { status: 'failed', last_checked: '2026-12-08T06:02:00Z', last_success: '2026-12-07T06:01:00Z' } }).state, 'not_collected');
  assert.equal(cov({ refusedInLastReceipt: true }).state, 'rejected');
  const ne = cov({ lastRevisionId: 95, pendingRevisions: 3 });
  assert.equal(ne.state, 'not_exported');
  assert.equal(ne.export_lag_revisions, 3);
});

test('a monthly official series is not stale between releases', () => {
  assert.equal(cov({ source: 'bls_incorporated', lastObserved: '2026-11-12' }).state, 'delivered');
  assert.equal(cov({ source: 'bls_incorporated', lastObserved: '2026-09-12' }).state, 'too_stale');
});

test('simulated and estimated records never masquerade as measurements', () => {
  for (const metadata of [{simulated:true},{estimated:'true'}, {synthetic:true}]) {
    const r=rev({metadata});
    assert.equal(selected(r, parseInclude(null)),false);
    assert.equal(selected(r, parseInclude('context,candidate,trial')),false);
    assert.equal(selected(r, parseInclude('synthetic')),true);
    assert.equal(selected({...r,op:'delete'}, parseInclude(null)),true);
    const out=toExportRow(r);
    assert.equal(out.measured,false);
    for(const [k,v] of Object.entries(metadata)) assert.equal(out.provenance[k],v);
  }
  assert.equal(selected(rev({metadata:{simulated:false, measure:'provider_estimated_total'}}),new Set()),true);
});
test('malformed values are not numeric zero, source coverage is retained and unsafe cursors fail', () => {
  const row=toExportRow(rev({raw_value:' ', metadata:{provider_total:350,requested_depth:10,returned_count:10,at_cap:true, source_url:'https://example.test/index'}}));
  assert.equal(row.value.raw,null);
  assert.equal(row.provenance.provider_total,350);
  assert.equal(row.provenance.source_url,'https://example.test/index');
  assert.ok('error' in parseCursor('9007199254740993','50'));
});

test('limits and cursors must be literal decimal integers', () => {
  for(const bad of [' 1','1e4','0x10','1.0','+1','001','-0',' ','9007199254740992']){
    assert.ok('error' in parseCursor(bad,null),bad);
    assert.ok('error' in parseCursor(null,bad),bad);
  }
});
test('an estimate update withdraws the earlier value without exporting a replacement by default', async () => {
  const { projectRevision } = await import('./pulse-export.ts');
  for(const metadata of [{synthetic:true},{simulated:true},{estimated:'true'},{data_quality:{supply:'simulated_estimate'}}]){
    const first=rev({metadata});
    assert.equal(projectRevision(first,new Set()),null);
    const update=rev({op:'update',metadata});
    assert.equal(selected(update,new Set()),false);
    const withdrawn=projectRevision(update,new Set());
    assert.equal(withdrawn?.op,'delete');
    assert.equal(withdrawn?.measured,false);
    assert.equal(withdrawn?.value.normalized,null);
    assert.equal(withdrawn?.value.raw,null);
    const diagnostic=projectRevision(update,new Set(['synthetic']));
    assert.equal(diagnostic?.op,'update');
    assert.equal(diagnostic?.measured,false);
  }
});
test('a delete retains identity without exposing withdrawn values or diagnostics',()=>{
  const row=toExportRow(rev({op:'delete',metadata:{query:'old-research',provider:'private-provider'}}));
  assert.equal(row.measured,false);
  assert.equal(row.value.raw,null);
  assert.equal(row.value.normalized,null);
  assert.equal(row.category,'aggregate');
  assert.doesNotMatch(JSON.stringify(row),/old-research|private-provider/);
});
test('provenance accepts typed scalar fields only',()=>{
  const row=toExportRow(rev({metadata:{provider:{debug:'private'},task_id:['private'], at_cap:'private',
    measure:'valid',requested_depth:{data:'private'},geography:['private'],provider_total:12}}));
  assert.doesNotMatch(JSON.stringify(row),/private/);
  assert.equal(row.provenance.provider_total,12);
  assert.equal(row.provenance.measure,'valid');
});
