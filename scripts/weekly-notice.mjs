// This module runs in github-script. All evidence validation and TypeScript
// imports run under setup-node in weekly-report.mjs, before issue handling.
import { replacedBy, weeksSection } from './weekly-issue-lib.mjs';

const bot = 'github-actions[bot]';
const mark = /<!-- pulse-weekly (\d{4}-\d\d-\d\d) (report|incomplete) -->/;
const legacy = /^(?:🔴 RED|🟡 AMBER|⚠️ audit could not run) — weekly pipeline audit (\d{4}-\d{2}-\d{2})$/;
const title = { AMBER:'🟡 AMBER', RED:'🔴 RED', INCOMPLETE:'⚠️ audit could not run' };

function monday(date) {
  const day = new Date(date + 'T00:00:00Z');
  day.setUTCDate(day.getUTCDate() - (day.getUTCDay() + 6) % 7);
  return day.toISOString().slice(0,10);
}
function identify(issue) {
  const first = String(issue.body || '').split('\n')[0].match(mark);
  if (first) return { ...issue, week:first[1], kind:first[2] };
  const old = issue.title?.match(legacy);
  if (old && issue.body?.includes('scripts/pipeline-audit.mjs')) {
    return { ...issue, week:monday(old[1]), kind:issue.title.startsWith('⚠') ? 'incomplete':'report' };
  }
  return null;
}

export async function weeklyNotice(github, context, result, now = new Date()) {
  if (!result || !['GREEN','AMBER','RED','INCOMPLETE'].includes(result.status) ||
      result.date !== now.toISOString().slice(0,10) || !result.text?.trim() || result.text.length > 48000) {
    throw new Error('No usable weekly receipt. Earlier incidents are unchanged.');
  }
  const repo=context.repo, issues=github.rest.issues;
  const run = `${context.serverUrl}/${repo.owner}/${repo.repo}/actions/runs/${context.runId}`;
  const week=monday(result.date), incomplete=result.status==='INCOMPLETE';
  const kind=incomplete?'incomplete':'report';
  const list=await github.paginate(issues.listForRepo,{ ...repo,labels:'pipeline-audit',state:'open',per_page:100 });
  const prior=replacedBy(Infinity,list).map(identify).filter(Boolean);
  if (prior.some(i=>i.week>week)) throw new Error('A newer weekly report already exists.');
  let number=null;
  if (result.status!=='GREEN') {
    const current=prior.find(i=>i.kind===kind && i.week===week);
    const previous=current ?? prior.find(i=>i.kind==='report');
    const heading=`${title[result.status]} — weekly pipeline audit ${result.date}`;
    const body=[
      `<!-- pulse-weekly ${week} ${kind} -->`,result.text,
      ...(incomplete ? [] : ['',weeksSection(result.text,previous?.body,Boolean(current))]),
    ].join('\n');
    if (body.length > 64000) throw new Error('Weekly report is too long. Prior issues retained.');
    number=current?.number;
    if (!current) {
      const made=await issues.create({ ...repo, title:heading, labels:['pipeline-audit'], body });
      number=made.data.number;
    } else if (current.body!==body || current.title!==heading) {
      await issues.update({ ...repo, issue_number:number, title:heading, body });
    }
    // An accepted request is not the same as a confirmed replacement.
    const saved=(await issues.get({ ...repo,issue_number:number })).data;
    if (saved.number!==number || saved.state!=='open' || saved.user?.login!==bot || saved.pull_request ||
        saved.body!==body || saved.title!==heading || !saved.labels?.some(l=>l.name==='pipeline-audit')) {
      throw new Error('Could not confirm the new weekly issue. Prior issues retained.');
    }
  }
  if (incomplete) return { status:result.status,number,closed:0 };
  let closed=0;
  for (const old of prior) {
    if (old.number===number) continue;
    const tag=`<!-- pulse-weekly-close ${week} ${number || 'green'} -->`;
    const params={ ...repo,issue_number:old.number };
    const comments=await github.paginate(issues.listComments,{...params,per_page:100});
    if (!comments.some(c=>c.user?.login===bot && c.body?.startsWith(tag))) {
      const note=number ? `Replaced by #${number}. It lists the open findings.` :
        `Both weekly checks completed. The dated audit is green. ${run}`;
      await issues.createComment({ ...params,body:tag+'\n'+note });
    }
    const updated=await issues.update({ ...params,state:'closed',state_reason:number?'not_planned':'completed' });
    if (updated.data?.state!=='closed') throw new Error('Could not confirm weekly closeout.');
    closed++;
  }
  return { status:result.status, number, closed };
}
