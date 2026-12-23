// The two commands are read-only. Only a complete, dated pair can replace a
// prior issue. Keep provider responses and process diagnostics out of reports.
import { spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { TRACKED } from '../supabase/functions/_shared/source-health.ts';
import { TRIAL_SOURCES } from '../supabase/functions/_shared/trials.ts';
import { isDueReading } from '../supabase/functions/_shared/reading.ts';
import { RECEIPT_SCHEMA_VERSION, RECEIPT_STATES } from './receipt-lib.mjs';

function sameSet(items, expected) {
  return Array.isArray(items) && items.length === expected.length && expected.every(k=>items.some(row=>row?.source===k));
}

export function verifiedAudit(result, now) {
  const { receipt:r, verdict, summary:s, findings } = result.body ?? {};
  if (!r || !s || r.schema_version !== RECEIPT_SCHEMA_VERSION || r.kind !== 'pipeline-audit' ||
      !['GREEN','AMBER','RED'].includes(verdict) || verdict !== ['GREEN','AMBER','RED'][result.code] ||
      r.verdict !== verdict || r.date !== s.date || !isDueReading(r.date,now) ||
      !sameSet(r.sources,TRACKED) || s.sourcesConfigured !== TRACKED.length ||
      !Number.isInteger(s.sourcesDelivering) || s.sourcesDelivering < 0 || s.sourcesDelivering > TRACKED.length ||
      !Array.isArray(findings) || !Array.isArray(r.findings) || findings.length !== r.findings.length) return false;
  if (r.sources.some(row => !RECEIPT_STATES.includes(row.state)) ||
      RECEIPT_STATES.some(k=>r.counts?.[k] !== r.sources.filter(row=>row.state===k).length)) return false;
  if (!findings.every((f,i)=>['red','amber','info'].includes(f?.severity) && typeof f.title === 'string' &&
      f.title === r.findings[i]?.title && f.area === r.findings[i]?.area && f.severity === r.findings[i]?.severity)) return false;
  const expected = findings.some(f=>f.severity==='red') ? 'RED' : findings.some(f=>f.severity==='amber') ? 'AMBER' : 'GREEN';
  if (expected !== verdict) return false;
  if (verdict === 'GREEN') return r.health_scoped_to_fwi === true && r.counts.healthy === TRACKED.length &&
    s.sourcesDelivering === s.sourcesConfigured && s.missingDays?.length === 0 && s.missingReadings?.length === 0 &&
    Number.isFinite(s.completeness) && s.completeness >= s.thresholds?.target && s.completeness <= 1 &&
    Number.isInteger(s.freshInputs) && s.freshInputs >= s.thresholds?.minHealthySourcesV2 && s.freshInputs <= TRACKED.length;
  return true;
}

export function verifiedTrials(result, date) {
  const { as_of, results } = result.body ?? {};
  if (result.code !== 0 || as_of !== date || !sameSet(results,TRIAL_SOURCES)) return false;
  return results.every(row => {
    const gate = Object.entries(row.gate ?? {});
    const validGate = gate.length === 7 && gate.every(([key, value], i) =>
      key.startsWith(i + ' ') && (i === 6 ? value === null : [null,true,false].includes(value)));
    return validGate && Number.isInteger(row.days) && row.days >= 0 &&
      row.ready_for_ruling === gate.slice(0,6).every(([,value]) => value === true) &&
      typeof row.relevance === 'string' && (row.impact === null ||
      (row.impact?.days === 28 && Number.isFinite(row.impact?.mean_shift))) &&
      gate[5][1] === (row.impact !== null);
  });
}

const line = s => String(s).replace(/[\r\n`<>@]/g,' ').replace(/\s+/g,' ').trim().slice(0,550);
export function weeklyReport(audit, trials, now = new Date()) {
  const checked = verifiedAudit(audit,now);
  const paired = checked && verifiedTrials(trials,audit.body.receipt.date);
  const date = now.toISOString().slice(0,10);
  const status = paired ? audit.body.verdict : 'INCOMPLETE';
  const report = [
    'Krish owns the weekly review. Check the [operator guide](https://github.com/krishanraja/fractionl-pulse/blob/main/docs/PULSE_OPERATIONS.md) before recovery.',
  ];
  if (!paired) {
    report.push(checked
      ? 'The trial check failed or its evidence does not match the audit date.'
      : 'The audit status or source receipt could not be verified.',
    'Preserve earlier findings and inspect this run before reconciling the week.');
  }
  if (checked) {
    const {summary:s,findings,verdict} = audit.body;
    report.push('',`### ${verdict} on ${s.date}`,
      `${s.sourcesDelivering}/${s.sourcesConfigured} configured sources delivered in the last 30 days. ${s.freshInputs ?? 'Unknown'}/${s.sourcesConfigured} fresh inputs for the reading.`,
      `${s.fabricatedDayCount} days with estimates, ${s.partlyUnmeasuredDays} with an unmeasured pillar, ${s.estimatedAndUnmeasured} in both groups.`);
    for (const item of findings.filter(f=>f.severity!=='info')) {
      report.push('',`${item.severity==='red'?'🔴':'🟡'} [${line(item.area)}] ${line(item.title)}`,
        line(item.detail || ''),line(item.fix || ''));
    }
  }
  if (paired) {
    report.push('','### Candidate inputs','A human ruling and dated method change are required before promotion.');
    for (const t of trials.body.results) {
      const impact = t.impact ? `${t.impact.mean_shift} points before linking` : 'Impact unavailable';
      const missing = Object.entries(t.gate).slice(0,6).filter(([,value])=>value!==true).map(([k])=>line(k));
      report.push('',`- ${t.source} · ${t.days} complete days · ${impact}. ${line(t.relevance)} ${t.ready_for_ruling ? 'Ready for a ruling.' : 'Check ' + missing.join(', ') + '.'}`);
    }
  }
  return { date, status, text:report.join('\n').trim() };
}

function localCommand(name) {
  const env = { ...process.env };
  delete env.RECEIPT_PATH;
  delete env.AUDIT_TODAY;
  const run = spawnSync(process.execPath,[fileURLToPath(new URL(name,import.meta.url)),'--json'],{
    timeout:240000, maxBuffer:4*1024*1024, encoding:'utf8', env,
  });
  try { return { code: run.status, body: JSON.parse(run.stdout) }; }
  catch { return {code:3,body:null}; }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const audit = localCommand('./pipeline-audit.mjs');
  const trials = localCommand('./trial-evaluate.mjs');
  const now = new Date();
  const result = weeklyReport(audit,trials,now);
  if (verifiedAudit(audit,now)) {
    writeFileSync('audit-receipt.json',JSON.stringify(audit.body.receipt,null,2));
    if (result.status !== 'INCOMPLETE') writeFileSync('trial-receipt.json',JSON.stringify(trials.body,null,2));
  }
  writeFileSync('weekly-report.json',JSON.stringify(result,null,2));
  console.log(result.text);
}
