# Weekly Pipeline Audit — Runbook

**Repo:** `krishanraja/fractionl-pulse` · **Live:** `pulse.fractionl.ai` · **Supabase:** `dtlcprcpvdomrehbejhw`
**When:** Monday morning. **Budget: 20 minutes, hard stop.**

This is the authoritative, versioned procedure. Change this file to change what
the weekly audit does — the schedule just points here.

**This is a maintained asset, not a project.** If it starts needing more than
twenty minutes a week, that is the finding, and the answer is probably to reduce
its scope rather than increase the budget.

**Standing rule: read the body, not the status code.** A pipeline that reports
success while writing nothing has failed. A source marked `healthy` that has not
delivered in two of its own cadences has failed. An API that returns 200 with a
stale `asOf` has failed.

---

## How this runbook is structured

Everything mechanical — counting, reconciling, diffing against last week — is in
`scripts/pipeline-audit.mjs`. It is read-only, needs no secrets, and is the
authority on *what is true*. The runbook below is about *what to do with that*.

Do not re-derive the checks by hand. The three times that went wrong are exactly
why the script exists:

- The runbook used to say "count the estimated days". The flag actually written
  is `metadata.data_quality.supply = 'simulated_estimate'`, so anything looking
  for the word "estimated" returns zero and reports a clean bill of health while
  38 simulated days sit in the published history.
- It used to say to search Gmail for `alerts@fractionl.ai`. Since 22af761 the
  deliverable sender is `onboarding@resend.dev` to a different mailbox, so that
  search can never find an alert.
- Reconciling three source sets by hand is a dozen paginated queries before any
  thinking starts, which is most of the twenty minutes.

The audit reads the checked-out source registry, method, alert configuration and thresholds. Compare their revision and environment with the deployed release. A local pass cannot prove the hosted scheduler or mailbox.

## 1. Run it

```bash
npm run audit          # human report, verdict first
npm run audit:json     # same thing, machine-readable
```

Exit codes: `0` GREEN, `1` AMBER, `2` RED, `3` the audit itself could not run —
which is itself a finding, because nothing has confirmed the pipeline is healthy.

The audit window ends on the verified early publication if present. Otherwise it ends on the reading due at 09:00 UTC. The operator guide is [Pulse operations](PULSE_OPERATIONS.md).

| Area | What it establishes |
|---|---|
| Coverage | Count each configured source once if it had an eligible observation across exactly 30 calendar dates. List other sources separately. Count the fresh inputs from the votes and context for the reading. A carried vote cannot count as fresh. |
| Schedule | Check each date for a daily voter and a verified score. Trials, holds, context and monthly releases alone cannot establish daily collection. Show older archive gaps over seven days separately. |
| Health | Distinguish failures, overdue or conflicting records, missing evidence and a fresh success without a measured observation. Review errors privately. |
| Shared dependencies | Group failures by provider and estimate the share of completeness at risk. Check whether the common dependency actually caused the failures. |
| Movement | Inspect daily values over 28 days, including flat categories with at least 14 observed dates. The citability diagnostic measures monthly inputs across 62 days. |
| Quality | Check coverage and fresh inputs against the cron thresholds. Require two adjacent seven-day periods to compare weeks. |
| Provenance | Reconcile dates with `docs/audit-baseline.json`. Check each simulated supply date in the latest year against public history and report any overlap with missing pillars. Other surfaces can establish disclosure only if they carry the date. |
| Alert path | Look for evidence of provider acceptance. Distinguish failure, fallback sender, missing receipt and receipt in a mailbox. |
| Public reading | Check the dated API score, band, votes and coverage against storage. Verify sitemap responses, titles and the pre-rendered score and band. |

### The trial lane

`npm run trial` applies the [candidate gate](CITABILITY.md) to the four registered trials. Use `node scripts/trial-evaluate.mjs --json` to retain the evidence for a decision. The check reads anonymous published scores and stored trial observations. It needs no supplier calls. An incomplete or stale publication, unreadable page, or changing row count stops the check.

- Inspect the latest relevance review, sample size, publisher concentration and expiration date. A result is only a candidate for a ruling. Krish owns the decision, timing and changelog.
- Count complete dated observations. A Google Jobs day needs the same six roles. The news series counts distinct sites. Reject conflicting rows, invalid measurements and estimates. The movement check requires at least 14 observed days in the last 28, variation by category and no provider or scale cap.
- Compare seven-day changes to each retained published input using pairs of actual dates. The comparison window includes the latest 71 dates or the v2 history if shorter. Exclude carried votes from pairs. A constant series or fewer than ten pairs leaves that comparison open. A maximum absolute correlation at or above 0.8 fails it.
- Measure the 28-day impact against the actual archived votes, including all promoted inputs, monthly releases and carried votes. Add one candidate and remove only its named predecessor for a replacement. The trial uses the existing seven-day carry window. A missing day beyond that window withholds impact. Report the shift before linking and whole-number rounding. Never change the live series to run the comparison.

The local exercise for these rules is `node --test scripts/trial-evidence.test.mjs scripts/audit-evidence.test.mjs`. Candidate data, hypothetical impacts and synthetic test fixtures stay out of the published calculation.

## 2. Judge what the script cannot

The script establishes facts. These need a person:

- **Is a failing source worth fixing, or should it be retired?** A source failing
  for a fortnight should be fixed or removed from the calculation, not left
  rotting in the denominator where it silently drags completeness. The script
  tells you what each one costs; the decision is yours.
- **Check one source by hand against its origin.** Pick a different one each
  week. If a pillar is sitting at exactly the value it produces when its provider
  caps the response, then a provider limit is being published as a market
  reading. Say so in the report rather than letting the number stand.
- **Did anything cite the index publicly this week?** Search for it. This is the
  entire reason the asset is being kept.
- **Do the sales-facing claims still hold?** `docs/DATA_SOURCES_ROADMAP.md`,
  `docs/SALES_PLAYBOOK.md` and the public API's own source lists all describe the
  index. The script catches weight-table drift; it cannot tell you that a deck
  claims live LinkedIn supply data while that source has been down for a month.

## 3. Verify the alert path when the week had an incident

Krish owns alert follow-up. When an incident met the alert conditions, compare its timestamp with the alert run and provider receipt. Check the configured recipient's inbox with authorised access. Provider acceptance alone cannot establish delivery. Reconcile any uncertain attempt before considering a new send. Keep addresses, provider messages and private identifiers out of issue bodies.

## 4. Report

Five lines. Source coverage, sources down, rows written, estimated-day count,
anything needing a decision. The script prints exactly these; add the judgement
from §2 and the deltas against last week.

Then, in order: incidents with root cause and the concrete fix (account, key,
plan, or code) ordered by index impact; deltas vs last week (sources
added/retired/recovered, completeness trend, history depth); and anything
threatening commercialisation — silent degradation, stale sales-facing claims,
single-vendor concentration.

**Verdict standard**

- 🟢 **GREEN** — on schedule, no failing sources, completeness ≥ target
- 🟡 **AMBER** — running but degraded, or any reconciliation drift
- 🔴 **RED** — missed day, completeness < 0.75, fewer fresh sources than the applicable method minimum,
  public API down, or any estimated value published as measured

**Decided 2026-09-21 (Krish): "attested success today but wrote nothing" is
AMBER, not RED.** It was raised as a candidate for RED on the grounds that the
pipeline publishing a false claim about itself is worse than a source being
visibly down. The ruling is that RED is reserved for the index being wrong or
absent, and this is the index being *thinly sourced while saying so* — the
finding names the source and its weight, and the health fix means it now
self-corrects on the next collection. Keeping RED scarce is what makes it mean
something. Do not re-litigate this weekly; if it recurs for the same source four
weeks running, that is a different finding about that source.

## 5. Escalate the same day

- **The estimated-day count changes.** An increase means someone ran a backfill
  or an estimation script against published history.
- **Any public surface presents an estimated value as measured.**
- Source coverage falls sharply.
- The pipeline writes nothing on a scheduled day.
- **Somebody cites the index publicly.** This is a good escalation.

## 6. Never do unattended

- Run any backfill or estimation script
- Change the weights
- Change published pricing
- Add or remove a data source
- Publish a change to the methodology

The audit is read-only. `scripts/pipeline-audit.mjs` writes nothing and needs no
secrets, which is what makes it safe to run unattended in CI. Propose fixes;
apply nothing.

## 7. Maintaining the baseline

`docs/audit-baseline.json` is the committed record of how many days carry an
invented value. It is what makes "the count went up" detectable at all.

Refresh it **only** after a deliberate, recorded decision — never to make a
finding go away:

```bash
npm run audit:baseline   # then review the diff and commit it
```

If the count moved and you did not intend it, that is the incident. Investigate
before touching this file.

## 8. The 10/10 review

Sections 1 to 7 answer "is it healthy". This one answers "could it be better",
which is a different question and the one that actually compounds. A pipeline
can be green every week and still be mediocre: healthy is the floor, not the
goal.

Run this after the verdict, every week, and produce **one ranked improvement**.
Not a list — the single change with the best ratio of index value to effort,
named, with why it is not already done. A week that produces "nothing to
improve" is a week the review was not done properly; say what the next-best
thing is even when it is small.

Score each dimension out of 10 against what it would take to be a 10, so the
number moves for a reason rather than by feel.

| Dimension | A 10 looks like |
|---|---|
| **Continuity** | No gap in `fwi_scores`, and no source with a gap against its own cadence. The index being continuous while its inputs are full of holes is a 6, not a 10 — check per-source coverage, not just whether the day exists. |
| **Honesty** | Every published value is labelled with how it was obtained. The estimated-day count matches `docs/audit-baseline.json` exactly. No surface presents an estimated value as measured, on an estimated day — tested, not assumed. |
| **Attribution** | Every status claim is derived from the thing it describes. Health from rows persisted, not from a collector's success flag. Alert delivery from a recorded send, not from a comment. Freshness from the rendered page, not from the cron having fired. Any claim the pipeline makes about itself that nothing verifies is a defect. |
| **Redundancy without waste** | A backstop exists for every scheduled step, and it no-ops when the primary worked. Paying a provider twice for the same row is not redundancy, it is a bug with a bill. Every scheduled actor that can write is identifiable from its own runs. |
| **Reachability** | A failure reaches a human who will act, by a path that has been observed working this quarter. An alert nobody has ever received is not an alert path. |
| **Concentration** | No single vendor credential gates more than ~15% of index weight without an independent backstop for the most exposed pillar. The audit already groups failures by credential; read that number as a risk, not just as a diagnosis. |
| **Value** | The index is being read, cited or queried by someone who is not Krish, and the sales-facing claims in `docs/DATA_SOURCES_ROADMAP.md` and `docs/SALES_PLAYBOOK.md` are all still true of the live pipeline. A perfect pipeline nobody uses scores low here, and that is the intended behaviour of this row. |

Two standing questions, answered in the report every week:

1. **What is the single change that would most improve this, and why is it not
   done?** If the answer is the same three weeks running, that is the finding —
   either do it or decide out loud that it is not worth doing.
2. **What does the pipeline currently assert about itself that nothing checks?**
   Every defect found on 2026-09-21 was of this shape: health attested from a
   success flag before the rows were dropped, an alert path described by a
   six-week-old comment, a rebuild cron whose success said nothing about the
   page, and "stale" health rows that belonged to a second pipeline nobody had
   told the audit about. Look for the next one.

This review is judgement, not mechanics. It stays outside
`scripts/pipeline-audit.mjs` on purpose: the moment a 10/10 standard becomes a
script assertion, it stops being a standard and becomes a threshold to pass.

**Scoring the Value row honestly requires `docs/DATA_QUALITY_STRATEGY.md`.** That
file is the improvement programme — validation against official statistics, the
effective number of independent inputs, error bars, and the weekly ratchet that
promotes or retires one source at a time. This review reports the score; that
programme is what moves it. They run on different days on purpose (§6 there):
when integrity and evolution share a session, the broken thing always wins and
the evolution work never happens.

---

## Automation

`.github/workflows/weekly-pipeline-audit.yml` runs on Mondays at 07:00 UTC and may write issues. It can see an early publication or the prior day if the new reading is still pending. Check the date in the report. The audit and candidate evaluation must both finish, agree on that date and have complete receipts. The job keeps the evidence for 90 days. Run `node --test scripts/weekly-*.test.mjs` for the simulated reporting and recovery checks.

Krish owns follow-up. An AMBER result keeps a review issue open. A RED result or incomplete report fails the job after reporting. An incomplete check leaves older findings in place. A same-week rerun reconciles its issue without adding another week to outstanding findings. Check the stored replacement before closing anything. Only a verified green pair can mark former incidents resolved. Verify mailbox delivery independently. A healthy audit never authorises trial promotion.

Before changing this workflow, review issue access and reporting rules, and test in an authorised isolated repository. A missing artifact, malformed receipt or failed issue readback blocks normal closeout. Preserve the open incidents and investigate the named step. Restore the prior workflow and scripts together if needed and suspend automated closeout until the cause is understood. Do not reconstruct or overwrite a lost receipt from memory.

**No scheduled session does the judgement halves, §2 and §8** (scheduled tasks
listed 2026-12-21; none is for Pulse). They happen only when someone runs
`/weekly-audit` in Claude Code on this repository. Run it against the newest
weekly audit issue and answer its "Needs a decision" items. It is read-only in
the same way the rest of the audit is: it proposes and reports, and applies
nothing.
