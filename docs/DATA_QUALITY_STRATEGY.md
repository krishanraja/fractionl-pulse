# Data Quality & Evolution Strategy

**Status:** Active. **Owner:** Krish. **Adopted:** 2026-09-21.
**Waiting for a decision:** [section 7](#7-proposal-28-december-2026-an-input-stuck-at-100-and-three-inputs-on-one-supplier), 28 December 2026.
**Companion:** `docs/WEEKLY_PIPELINE_AUDIT.md` (is it working) — this file is
*is it getting better*. The two are deliberately separate; see §6.

---

## The premise

Pulse currently answers "how many inputs does it have" with a count. That was
the right claim at twenty sources built by one person. It is the wrong claim for
an instrument a data business is meant to respect, because a count says nothing
about how much *information* is in it.

Three things are true of the pipeline today and none of them are visible in the
count:

1. **Nothing validates the index against reality.** Twenty inputs feed a
   composite that has never been checked against an external measure of the
   thing it claims to track. A buyer's data team will ask this first, and the
   honest answer right now is "we don't know".
2. **The inputs are not independent, and the repo already knows it** — every
   surface carries the "inputs are not all statistically independent" caveat.
   Four news APIs and four search-derived series are not eight signals. Nobody
   has measured how many they actually are.
3. **The number has no error band.** Completeness says how much of the evidence
   base arrived. It does not say how much the answer would have moved if a
   different subset had arrived, which is the question a reader actually has.

The retirement of `serpapi_supply_trends` on 2026-09-21 is the proof case. It
was not broken. It ran, reported success, and measured something with no
variance — a search-volume floor — for months, and moved the headline by −1.08
on half of all days. A count-based view could never have caught it. A
contribution-based view catches it in week one.

**So the strategy is: stop counting sources, start measuring information.**
Everything below is free or near-free, because the constraint is real and
because a quality programme that needs budget approval is a quality programme
that does not happen.

---

## 1. Validation: anchor the index to official statistics

The highest-value thing available, and it costs nothing, because the data is
already being collected.

`bls`, `fred` and `census_acs` are currently **context** inputs — collected,
excluded from the composite. That is the correct treatment for the composite and
the wrong treatment for the programme. Promoted to a **validation set** rather
than an input, they answer the question the composite cannot ask of itself.

The method:

- Hold the official series out of the composite permanently. A validation set
  that feeds the thing it validates is not a validation set.
- Each week, compute the correlation between the FWI (and each pillar) and each
  official series at lags 0 to 12 weeks. Official statistics are slow; if the
  FWI leads them, that is the claim worth having, and if it tracks nothing, that
  is worth knowing before a partner discovers it.
- Report the coefficient, the lag, the sample size and the confidence interval.
  Never report a correlation without its n — at 15 weekly observations almost
  anything looks significant.

Candidate anchors, all free APIs, in order of how directly they measure the
phenomenon:

| Anchor | Why it is the right anchor | Status |
|---|---|---|
| BLS JOLTS job openings, professional & business services | Closest official measure of the demand the index claims to track | Verify availability |
| Census Business Formation Statistics, high-propensity applications | Fractional operators incorporate; formation velocity is the supply-side ground truth | Verify availability |
| FRED nonemployer / incorporated self-employed | The population fractional executives come from | Partly wired via `fred` |

**Success looks like:** a published, dated statement of the form "the FWI's
demand pillar leads BLS JOLTS professional-services openings by N weeks at
r = X, n = Y". That single sentence is worth more than five more inputs.

**Failure is also a result.** If the correlation is near zero, the index is
measuring conversation rather than market, and it should say so on the
methodology page rather than wait to be caught.

**First measurement, 2026-09-24** (`scripts/validate-anchor.mjs`, daily era
2026-06-01 to today, lag 0, one row per official release rather than one row
per day — see the script header for why a daily join would overstate n).

```
BLS JOLTS job openings (total nonfarm)        n = 5 releases
  r(FWI demand)   = -0.326   95% CI [-0.94, 0.78]
  r(FWI overall)  = -0.447   95% CI [-0.95, 0.72]

FRED initial jobless claims (ICSA)            n = 5 releases
  r(FWI demand)   =  0.312   95% CI [-0.79, 0.94]
  r(FWI culture)  = -0.902   95% CI [-0.99, -0.10]

Census ACS self-employment                    1 distinct value in 116 days
  skipped — zero variance across the daily era, not usable as an anchor
```

**The result is not a correlation, it is that the pipeline is too young to
validate yet, and that is worth knowing precisely rather than approximately.**
Every anchor except Census ACS produced *a* number, and every CI except one
spans nearly the full [-1, 1] range — at n = 4-5 independent releases that is
the correct CI, not a bug, and no coefficient here should be read as evidence
of anything. The one exception, FRED ICSA against the culture pillar
(r = -0.90, CI excludes zero), is flagged and explicitly not claimed: eight
pillar × anchor pairs were tested at n = 5, and one CI excluding zero by
chance alone is the expected outcome of that many comparisons, not a
discovery. It should be re-checked once FRED has more releases, not acted on.

**Second measurement, 2026-10-01** (`scripts/validate-anchor-weekly-20261001.mjs`,
`node scripts/validate-anchor-weekly-20261001.mjs`). The 2026-09-24 note above says FRED ICSA is capped
at n = 5-6 until late November because Pulse only started collecting it on
2026-08-11. **That cap was wrong, and it is recorded as wrong.** ICSA is public
back to 1967 on the keyless FRED CSV endpoint; the only real limit is the FWI's
own daily era. Weekly FWI means against weekly ICSA give n = 15 complete weeks
(2026-06-13 to 2026-09-19) at lag 0, not 6.

```
FWI demand vs ICSA, lag 0       levels   n = 15  r = -0.008  CI [-0.52, 0.51]
FWI overall vs ICSA, lag 0      levels   n = 15  r =  0.179  CI [-0.37, 0.63]
FWI demand vs ICSA, lag 0       WoW chg  n = 14  r =  0.739  CI [ 0.34, 0.91]   Spearman 0.741
FWI overall vs ICSA, lag 0      WoW chg  n = 14  r =  0.641  CI [ 0.17, 0.87]
Lags 1-6, all four fields, levels and changes: every other CI spans zero
(n = 8-14); no lead of the FWI over claims is visible at any lag tested.
```

**What was measured:** levels show no relationship at any lag. Week-over-week
changes in the demand pillar move with changes in claims in the same week
(r = 0.74, n = 14), robust to dropping any single week (0.63 to 0.79) and to
rank correlation. **What is inferred, and not claimed:** this is 2 hits out of 56
comparisons (7 lags x 4 fields x 2 transforms), the overall hit is not
independent of the demand hit, the sign was not pre-registered, and the
strongest single week is the seasonal July auto-retooling dip in claims. It is a
lead for a pre-registered retest, not a validation. It is also lag 0, not the
"FWI leads the official series" claim §1 says is worth having, and that claim
is not supported: nothing at lags 1-6 clears zero. **Pre-registered for the
retest:** demand-pillar WoW change vs ICSA WoW change, lag 0, positive sign,
single test, to be read once n >= 24 weeks (about 2026-11-21), with the result
reported whichever way it falls.

**Census ACS fails the same test `serpapi_supply_trends` failed** for a
different reason: it collects successfully every day and carries zero
information, because ACS 5-year estimates update annually and the collector
has only ever seen the one 2023 value. It should not be treated as a
candidate anchor going forward; it may still be worth keeping as a slow
background context signal, but it cannot validate anything on the timescale
this programme runs on.

**What would unblock this, in order of speed:**
- FRED ICSA is the fastest path — it releases weekly and Pulse only started
  collecting it 2026-08-11 (5 releases so far). Continuing collection with no
  other change reaches n ≈ 12-15 (the point a CI stops spanning the full
  range) in roughly 7-10 more weeks, around late November 2026.
- BLS JOLTS releases monthly, so the same n ≈ 12-15 threshold is 12+ months
  away on the currently wired series regardless of how much BLS history is
  pulled — the FWI's own daily era, not BLS's, is the limiting length.
- **Done 2026-09-24:** the professional & business services series this
  section names as the better anchor is now collected. `JTS540099000000000JOL`
  is confirmed correct against the BLS series directory
  (`download.bls.gov/pub/time.series/jt/jt.series`): seasonally adjusted, job
  openings level, industry code `540099` = "Professional and business
  services" per `jt.industry`, covering 2000-M12 to 2026-M07 — the same
  coverage as the total nonfarm series. It is added to `ingest-signals`'
  `BLS_SERIES` rather than replacing total nonfarm, under its own category
  `job_openings_pbs`. Two reasons: the series sit at different levels
  (trailing-12 means 1,237 vs 7,106 thousand openings), so reusing the
  `job_openings` category would write a step change into the middle of the
  column this script correlates on and manufacture a spurious result; and
  both series ship in the one BLS request that already runs, so keeping the
  broader control costs nothing. Both stay `signal_type: 'context'`, so the
  composite, the weights and the published input count are unchanged.
  Its own n starts at zero: the first release lands at the next monthly
  JOLTS publication, so it reaches n ≈ 12-15 around late 2027. That is the
  cost of not having wired it sooner, and it is why it is wired now.

**Third measurement, 2026-10-15** (`scripts/validate-anchor-weekly.mjs`,
`npm run validate:weekly`). The first measurement's limit on n was our own
collector, not the world: FRED ICSA and Census Business Formation Statistics
are public, keyless and carry full weekly history. Pulling them directly and
joining to the FWI's weekly mean (daily era, 19 complete weeks to 2026-10-10)
gives n = 17-19 instead of 5-6. The "wait until late November" recommendation
above was therefore wrong about what was needed: it needed a different
script, not more weeks of collection. Recorded as such.

```
Census BFS high-propensity applications (the named supply-side anchor)
  YoY level, lag 0:  r(overall) -0.04  n=18  95% CI [-0.50, 0.43]
                     r(demand)  -0.06  n=18  95% CI [-0.52, 0.42]
  week-on-week change, lag 0: r(overall) 0.10, r(demand) 0.10  n=17 (CIs span +/-0.5)
Census BFS all / planned-wages: lag-0 r within +/-0.30 on every pillar, every CI spans zero
FRED ICSA, levels, lag 0: r(overall) 0.01  n=18  CI [-0.46, 0.48]
FRED ICSA, week-on-week change, lag 0:
                     r(overall) 0.66  n=17  CI [0.26, 0.86]
                     r(demand)  0.69  n=17  CI [0.31, 0.88]
```

288 correlations were computed (4 anchors x levels/changes x lags -4..+4 x 4
pillars), so about 14 would exclude zero by chance alone. Read plainly:

- **Measured: at lag 0 the FWI does not co-move with business formation.**
  High-propensity applications, the closest free measure of fractional
  operators setting up, correlate at r ~ 0 with every pillar, and the CIs
  (about +/-0.45) rule out anything stronger than a moderate relationship at
  this n. This is the near-zero result the strategy said to report, not retry.
  It is not yet proof the index tracks conversation rather than market: 19
  weeks is one summer, BFS has no obvious reason to lead or lag a
  search-derived demand series by exactly zero, and the lagged scan found
  nothing stable (every strongest-lag cell is one of 288).
- **Measured, exploratory, post hoc: ICSA week-on-week change correlates with
  FWI change** (0.66 overall, 0.69 demand; Spearman 0.67; leave-one-out range
  0.58-0.75, so no single week drives it). But split in half it is 0.89 at
  n = 8 then 0.27 at n = 9, i.e. front-loaded, and it is one cell found by
  scanning 288. It was not a pre-registered hypothesis and is **not claimed**.
- **Inferred, unverified:** a positive sign (claims rising as the index
  rises) would fit a countercyclical story, fractional demand rising with
  layoffs, but no mechanism has been checked and a shared artefact (an input
  that reads layoff news) has not been ruled out.

**Pre-registered for the next read** (written before the data exists): over
the weeks after 2026-10-10, the lag-0 correlation of weekly ICSA change with
weekly FWI overall change is positive. Test it on the out-of-sample weeks only,
not on the pooled series. If it is not positive at n >= 10 new weeks, record
the ICSA cell as a chance finding.

**Superseded recommendation (2026-10-15, see above):** re-run `node scripts/validate-anchor.mjs` in this same
Thursday session once FRED ICSA crosses ~12 releases (~late November 2026);
until then, no anchor here supports a claim in either direction and none
should be published.

**Retest continuity (2026-10-18 consolidation):** both dated commitments
remain. Re-run the 2026-10-01 demand-pillar test with
`node scripts/validate-anchor-weekly-20261001.mjs` at n >= 24 weeks, and the
2026-10-15 overall-pillar test on its ten new out-of-sample weeks only.
The current `npm run validate:weekly` runs the later four-anchor method.
The dated script preserves the earlier method for reproducing that result;
merging the two measurements does not turn either exploratory result into
a validated claim.

**Pre-registered 2026-10-23, written and committed before the data was
pulled: a fourth anchor, Indeed Hiring Lab job postings.** Indeed publishes a
daily, keyless job-postings index by occupational category from February 2020
(`github.com/hiring-lab/job_postings_tracker`, `US/job_postings_by_sector_US.csv`,
`total postings`). It is the only free anchor at the FWI's own frequency, and
it measures advertised demand for the functions the six FWI roles lead. The
anchor is the unweighted mean of four categories chosen for their role
mapping, fixed now: Accounting (CFO), Marketing (CMO), Software Development
(CTO), Management (COO, CEO). Held out of the composite permanently.

- **Single primary test:** weekly (Saturday-ending, daily era, complete weeks
  only) week-on-week change in the FWI **demand pillar** against week-on-week
  change in that anchor, lag 0. Hypothesis: positive. Report r, n and the 95%
  CI whichever way it falls.
- **Secondary, reported but not claimed:** the same on levels, and on the FWI
  overall. No lag scan; a scan is how the 288-cell result above found its one
  cell.
- **Pass, stated in advance:** r > 0 with a CI excluding zero. A CI that spans
  zero is reported as "no detectable relationship at this n", not retried.

Found during the 2026-10-23 citability sprint (`docs/CITABILITY.md`), which
also found that 8 of the 16 weighted inputs never moved in the daily era. That
finding does not change this test; it is the published series that is tested.

**Fourth measurement, 2026-10-23, the pre-registered test above**
(`scripts/validate-anchor-indeed.mjs`, `npm run validate:indeed`; the
pre-registration is commit `e4d5572`, this result the commit after it).

```
PRIMARY   FWI demand WoW change vs Indeed anchor WoW change, lag 0
          r = -0.53   n = 18   95% CI [-0.80, -0.09]    FAIL, opposite sign
SECONDARY (reported, not claimed)
          overall WoW change   r = -0.30  n = 18  CI [-0.67, 0.20]
          demand level         r =  0.57  n = 19  CI [ 0.16, 0.82]
          overall level        r =  0.37  n = 19  CI [-0.10, 0.71]
```

**The hypothesis failed, and it failed the wrong way.** Week to week, the
demand pillar moved against advertised postings for the functions its roles
lead. Measured: the sign and the n above. The first explanation tried,
that the pillar's weekly change is composition noise from which role rows
arrived, **does not survive a check**: rebuilding the demand pillar with one
vote per source and a missing source carried forward (`node
scripts/seam-impact.mjs --series`, variants B and C) gives r = -0.42 and
-0.55 at the same n=18. That check was post hoc and is not a test. The
mechanism is unknown. One untested reading is that postings naming
"fractional" move against full-time postings for the same functions; nothing
here supports it beyond the sign. The positive levels correlation is
secondary and both series drifted over the summer, so it is not claimed
either. This is the
publishable statement: **as of 2026-10-23 the FWI is not validated against any
held-out official or market measure at n = 17 to 20 weeks.**

---

## 2. Independence: publish the effective number of inputs

A weekly correlation matrix across the twenty inputs, and from it a single
published number: the **effective number of independent inputs**.

Use the participation ratio of the correlation matrix's eigenvalues — for a
matrix with eigenvalues λᵢ, `(Σλᵢ)² / Σλᵢ²`. Twenty perfectly independent
inputs give 20. Twenty perfectly correlated inputs give 1. The real answer is
somewhere in between and is almost certainly closer to 5 than to 20.

Two reasons this is worth doing, and the second is the important one:

- **It makes the weight table honest.** If `newsapi`, `mediastack`,
  `brave_news` and `guardian` move together at r > 0.9, their combined 0.12
  weight is buying one signal at four times the price, and either three of them
  should go or the weights should reflect it.
- **It is a claim nobody else in this category makes.** "Twenty inputs" is a
  marketing number that every competitor can match by adding RSS feeds.
  "Twenty inputs, 6.2 effective" is an admission that reads as rigour, and it is
  the kind of thing the buyer's own data team cannot say about their own
  dashboards. Publishing your own weakest number is the strongest available
  credibility move, and it is free.

Cost: one query and about forty lines of maths, run weekly.
Built and running: `scripts/quality-metrics.mjs`.

**First measurement, 2026-09-21** (113 days, 16 sources with enough overlap):

```
Effective inputs   10.7 of 20 tracked (53.5% of the count)
No pair of inputs correlates at |r| >= 0.8
Most redundant:    serpapi_trends 0.45, serpapi_linkedin 0.40, sec_edgar 0.37
                   (mean |r| against every other input)
```

**This contradicted the hypothesis above and the hypothesis was wrong.** The
expectation written into the first draft of this file was that the four news
APIs would collapse into one signal and the effective count would be nearer 5
than 20. It is 10.7, and not one pair reaches the 0.8 redundancy threshold. The
inputs are substantially more independent than the count suggested they would
be. Recorded here rather than quietly edited out, because a strategy that only
keeps its correct predictions is not evidence of anything.

The claim to publish is therefore **"20 tracked inputs, 10.7 effective"** — and
it is a stronger claim than expected, which is the opposite of the usual reason
for publishing your own weakest number.

**Correction, 2026-10-23: the 10.7 was a measurement error, and the hypothesis
was right.** The script set the correlation of a zero-variance input to 0, and
the participation ratio reads a row of zeros as a perfectly independent input,
so every input that never moves added about one to the count. Eight weighted
inputs never moved in the daily era (`brave_news`, `brave_web`, `reddit`,
`brave_talent` read the collector's page size of 20; `guardian` and
`mediastack` read 0; `podchaser` and `gofractional` sit at the normalizer's
ceiling). With them reported separately rather than counted, the measured
figure on 2026-10-23 is **4.4 effective inputs** (145 days, 8 moving
sources). "Closer to 5 than to 20" stands. The 10.7 and 11.3 figures are
superseded, and the public surfaces that quote 10.7 are corrected under
`docs/CITABILITY.md`.

---

## 3. Error bars: say how much the answer could have moved

Completeness is a coverage number. It does not tell a reader how much the score
depends on which sources happened to arrive.

Bootstrap it. For each published day, resample the available sources with
replacement a few hundred times, recompute the composite each time, and publish
the interquartile range beside the score. Pure arithmetic over data already in
the table — no new collection, no provider, no cost.

What it buys: a day at completeness 0.90 where the present sources agree is a
tight band; a day at 0.90 where they disagree is a wide one. Those are different
days and the index currently reports them identically. It also gives the weekly
audit a far better degradation trigger than a completeness threshold — the
question stops being "did enough arrive" and becomes "did enough arrive to say
anything".

**First measurement, 2026-09-21** (`scripts/quality-metrics.mjs`, 500 draws/day,
seeded so a band never moves when nothing moved):

```
Latest 2026-09-21   median 52.4   IQR ±3.3   90% span 16.7 points
Last 28 days        mean IQR 7.0 points
Widest day          2026-09-12, 90% span 22.1 points
```

**This is the most actionable number in this document and it is a problem.** The
FWI is published to one decimal place. The resampling says that on a typical
recent day, the composite would have landed anywhere in a ~7-point interquartile
range on a different draw of the same day's sources. A tenth of a point is two
orders of magnitude finer than the evidence supports, and every surface — the
page title, the API, the RSS feed, the OG image — carries that false precision.

What it measures, precisely, so it is not over-read: the dispersion of the
composite under resampling *which of the day's arriving sources feed each
pillar*. It is not a confidence interval on the true state of the market, and it
should never be described as one. It answers "how much does today's number
depend on which sources happened to show up", which is a question the index
currently cannot answer at all.

The decision this forces, and it is Krish's: publish the band beside the score,
round the score to something the evidence supports, or both. The recommendation
is both — a whole number with a stated band is more credible than a decimal with
none, and "52 ± 3" survives scrutiny that "52.6" does not.

---

## 4. New inputs: hard signals, not more search

The next input should not be another way of counting the word "fractional" on
the internet. Judge every candidate on **marginal information**, not on whether
it is free and easy — the correlation matrix from §2 is the test, and a
candidate that correlates above 0.8 with an existing input is rejected however
cheap it is.

Ranked candidates, all free, all independent of search and news:

1. **SEC EDGAR full-text search on 8-K Item 5.02.** Item 5.02 is
   "Departure of Directors or Certain Officers; Election of Directors;
   Appointment of Certain Officers". It is a legally required filing that
   directly records executive transitions, including interim appointments. This
   is the single strongest free signal available to this index: a hard,
   audited, dated record of the exact event the index is about, with no search
   engine between the event and the measurement. The repo already talks to
   EDGAR for Form D, so the access pattern is known.
2. **Census Business Formation Statistics.** Weekly and free. Business
   applications with high propensity to become employers, which is the closest
   free proxy for fractional operators setting up.
3. **Companies House (UK) director appointments.** Free API, structured
   appointment and resignation records. Not for the current index — the US
   scoping is a deliberate claim — but it is the cheapest possible path to a
   second geography if that is ever wanted, and worth knowing the shape of.

**Shipped 2026-09-21: `sec_exec_transitions`, probationary.** Candidate 1,
implemented and collecting. SEC full-text search over 8-K filings, free, no key,
no provider account. Verified volumes over the 90 days to 2026-09-21:
"interim chief financial officer" 381 filings, "interim chief executive officer"
337.

Two terms only, and the restraint is the entire lesson from
`serpapi_supply_trends`. The obvious extensions all sit at the reporting floor
and were rejected on the spot for exactly the reason the retired source was
retired: "interim chief operating officer" 4, "interim chief technology officer"
4, "fractional chief financial officer" 7, "fractional chief marketing officer"
0, "interim chief marketing officer" 0. A term that cannot move is not evidence,
however relevant it sounds. Adding all seven would have rebuilt the exact defect
this programme exists to prevent, on day one.

It is **probationary**: collected and stored, zero weight, excluded from the
composite and from the published input count, declared in `PROBATIONARY_SOURCES`
in `ingest-signals` and understood by the weekly audit. It earns weight from a
measured result under §5 or it is dropped. A candidate source that silently
starts moving the published number before anything has validated it is how an
index loses the right to be called one.

**First evaluation, 2026-10-22: not promoted, and the stored series cannot be
promoted as specified** (`scripts/evaluate-sec-candidate.mjs`,
`npm run evaluate:sec`, outcome 2). Track record: 26 daily rows since
2026-09-21, which is 31 days, so a short series by this section's own standard.
Worse, the stored value is a rolling 90-day count: raw 687 to 743 (CV 1.9%),
normalised 48 to 52 across all 26 rows. That is the `serpapi_supply_trends`
defect again, a near-constant, produced here by the window rather than a
reporting floor. The same filings counted per calendar week (SEC full-text
search is keyless and has history) swing 35 to 115 a week (CV 35%), so the
information is in the data and the 90-day window averages it away.

Measured on the weekly counts, daily era, n = 20 independent weeks
(2026-06-01 to 2026-10-18). The test was fixed before reading any data: total
weekly filings against the demand pillar, levels, lag 0.

```
filings vs demand pillar, lag 0     n = 20   r = 0.35   95% CI [-0.11, 0.69]
  leave-one-week-out range 0.26 to 0.42
```

The CI spans zero: no relationship is demonstrated, and this is not a rejection
of the idea either, since the CI does not rule out a moderate one. The 15
exploratory cells (leads 0-2 weeks and week-on-week changes, four fields) are
not claimed. Four exclude zero against about 0.8 expected by chance: culture
levels (r = 0.54), culture week-on-week (0.68), culture at a 2-week lag
(-0.49, wrong-signed), supply week-on-week (-0.48). The two culture positives
fall to 0.27 and 0.37 when the single week of 2026-08-03 (115 filings, the
series maximum) is dropped, so one week produced them. That is measured; that
a news-led culture pillar reacted to the same event that produced the filings
is an inference.

**Verdict: stay probationary, zero weight, no promotion on this evidence.**
Proposed, not applied (it changes what a collected series means, so it is
Krish's call): re-specify the collected value as a 7-day filing count in place
of the 90-day count, with an effective date and no restatement of the stored
rows. Re-run this script at n >= 30 weeks (about 2026-12-28); promotion needs
the pre-registered primary CI to exclude zero and a max |r| below 0.8 against
every existing input.

Explicitly rejected: anything requiring a scraper against a site whose terms
forbid it, and anything that is a fourth news API. The first is a legal risk for
a published instrument and the second adds cost without adding information.

---

## 5. The ratchet: how it actually improves

A strategy document that is read once is worth nothing. This one is enforced by
a weekly session that must produce exactly one of four outcomes:

1. **A validation result.** One anchor, one correlation, with its lag and n.
2. **A promotion.** One candidate source evaluated against the correlation
   matrix and either wired up or rejected, with the number that decided it.
3. **A retirement proposal.** Any input whose correlation-adjusted marginal
   contribution has been below the floor for four consecutive weeks. This is the
   systematic version of what happened to `serpapi_supply_trends` by accident.
4. **A quality primitive.** One of §2 or §3 built and running.

One per week. Not a backlog, not a list — a list is how this dies. If a week
produces none of the four, the reason is the finding and it goes in the report.

**The floor rule.** An input earns its place by moving the answer. An input that
correlates above 0.8 with a cheaper input, or whose removal changes the
composite by less than the published error band, is not evidence — it is
decoration with a running cost. Four consecutive weeks below the floor and it is
proposed for retirement, with the measured impact stated, the way §2 of
`DATA_SOURCES_ROADMAP.md` now states it for `serpapi_supply_trends`.

**Built 2026-09-25** (`scripts/quality-metrics.mjs`, outcome 4 — a quality
primitive): the floor rule as written names a specific number, "the composite
changes by less than the published error band" if a source is removed, and
nothing computed that number. §2 measured redundancy (mean |r| against other
inputs) and §3 measured the band, but redundancy is a proxy for the floor
rule, not the test itself — a source can correlate with nothing and still
move the composite by less than noise. The script now does the literal test:
for every day a source contributed, it recomputes the composite with that
source's rows pulled from its pillar and records the swing, then compares the
mean swing to the 28-day mean IQR band from §3.

**First read, 2026-09-25**, 117 days, 16 composite-eligible sources:

```
Band (28-day mean IQR)                              6.79 points
Every one of 16 sources reads below it, range 0.30 (newsapi) to 5.40 (serpapi_linkedin)
```

**This is a result, not a bug, and it changes what the floor rule can mean in
practice.** Every pillar but supply carries several sources, so one source's
share of a pillar's mean is diluted by the others in it, while the band is
resampled across all three pillars at once — noise that accumulates across
the whole composite against a swing that is confined to one pillar. Applying
the rule exactly as written, every source in a multi-source pillar will
structurally under-run a composite-wide band, four weeks running, regardless
of whether it is redundant. Read literally, the rule would propose most of
the index for retirement at once, which cannot be the intent — §5 exists to
retire one input at a time on a measured case, not to empty the pillars.

**Decision needed, not yet Krish's call:** compare a source's swing to a
band scoped to its own pillar (recomputed the same way, resampling only that
pillar) rather than the whole-composite band, or keep the composite-wide
band but raise or lower the bar it is compared to. No source is proposed for
retirement from this first read either way — one week is one week, and §5
requires four consecutive reads under whichever floor is adopted. The number
above is recorded so the four-week clock, once it starts, starts from a
comparison that has been thought through rather than the first one that ran.

**Built 2026-10-08** (`scripts/quality-metrics.mjs`, outcome 4, finishing the
half-built item above). The band-scope decision was pending, so the script now
computes the pillar-scoped version and tests whether it can work at all.
Measured, 130 days of daily era, last 28 days for the reads:

```
Pillar-scoped band (swing in the pillar mean vs that pillar's own bootstrap IQR)
  13 of 16 sources read BELOW it in all four weekly windows.
  The only ones above: serpapi_linkedin and brave_talent (supply, 2-3 sources).
```

**The pillar-scoped band does not rescue the rule, and the reason is
structural, not empirical.** Dropping one of k sources moves the pillar mean by
about sd/(k-1); the bootstrap IQR of that mean is about 1.35·sd/√k. For any k
of 3 or more the swing is the smaller number whatever the source does. Culture
has 12 sources, so a pillar-scoped floor flags the whole pillar. Both scopes of
"swing below the band" are therefore uninformative; this is inference from the
algebra, checked against the output above, not a separate measurement. The
2026-09-25 composite-wide read and this one agree for the same underlying
reason.

What can single a source out is the swing **relative to its same-pillar
peers** (median of their swings, which controls for k). Under a provisional
test of "under half the peer median in all four weekly windows", exactly two
sources qualify, both culture:

```
newsapi      peer ratio 0.31  4/4 weeks   weight 0.04   composite swing 0.35 pts
brave_news   peer ratio 0.40  4/4 weeks   weight 0.03   composite swing 0.61 pts
```
(`brave_web` is 3/4, `hn` and `gofractional` 2/4 on 16-17 days only, so not
read.) The 0.5 threshold is mine, chosen before looking at where the gap falls
but not adopted by Krish; treat it as a candidate definition, not the floor
rule. A low ratio means the source sits close to the pillar consensus. That
can mean redundant, or it can mean a good instrument that agrees with its
peers; the correlation matrix says no pair reaches |r| 0.8, which argues for
the latter. So no retirement is proposed. Next week's read says whether the
pattern holds on a fifth week.

**Decision needed (Krish):** adopt the peer-relative test as the §5 floor rule
(recommended: it is the only version of the three that can return a
non-trivial answer), and keep composite-wide and pillar-scoped band comparisons
as printed context only.

---

## 6. Why this is separate from the weekly audit

`docs/WEEKLY_PIPELINE_AUDIT.md` asks whether the pipeline is working. This asks
whether it is getting better. They are run as separate sessions on separate days
for one reason: when they share a session, the broken thing always wins. A
failing collector is concrete and urgent, and building a correlation matrix is
neither, so the correlation matrix never gets built. Monday is integrity.
Thursday is evolution. A red pipeline on Thursday defers the evolution work to
the next week rather than consuming it.

Both sessions are read-only against production. Everything here is a proposal
until Krish decides, because every item in §1 to §4 changes what the published
number means, and that is his call and not an agent's.

---

## 7. Proposal, 28 December 2026: an input stuck at 100, and three inputs on one supplier

**Status:** Krish asked for the new scoring to be built on 30 December. It is built and switched off: section 8 has the entry checks and the steps to switch it on. The supplier questions below still wait for him.

### The first problem: the LinkedIn input can no longer move

One of the ten inputs estimates how many people on LinkedIn describe themselves as a fractional CFO, CMO, CTO or COO. It uses Google's estimated number of results for each role. A formula turns that number into a score from 0 to 100, and the formula reaches 100 at 10,000 profiles (`normalizeSupplyCount` in `ingest-signals/index.ts`).

The smallest of the four roles now counts about 45,000. Every role therefore scores 100 every day. The real numbers still go up and down, and the index cannot see it. The daily quality check has flagged the input as not moving since 20 December. The North Star streak needs 10 out of 10 for citability, and that needs every input to move, so the streak cannot start while this stands.

The formula has been left exactly as it is. A different formula is a different measurement.

### Two ways to fix it

| | Option A: compare each role with its own recent past | Option B: keep the formula, raise its ceiling |
|---|---|---|
| **How it scores** | 50 means "the same as the last 28 days". Higher or lower means above or below that, by how unusual the day is (`50 + 10z`, the rule Google Trends already uses in this index) | The same logarithm, reaching 100 at 1,000,000 profiles in place of 10,000 |
| **A role at 45,000 today** | About 50, moving daily | 78 |
| **What a 10% rise does** | Depends on how much the count normally moves | Adds 0.7 of a point, so it rounds to one point or none |
| **Can it get stuck again?** | Only if the count itself stops moving | At one million profiles. It may also look still for weeks, because small changes round away |
| **Main weakness** | It shows change, not size. A steady rise fades back to 50. It would also turn noise in Google's estimate into movement | It may pass the movement check only just, or not at all |

### What it does to history

Nothing already published is changed under either option. The new version starts on a chosen day, called a seam, as the version of 26 October did. Each row keeps the version it was made under.

Supply is 20% of the index and has three inputs, so this input is about 6.7% of the whole. If it fell from 100 to 50, the index would drop by about 3.3 points for no real reason. At 78 it would drop by about 1.5 points. A linking step, measured over 28 days before the seam as in October, removes that jump. These two figures are arithmetic from the weights. They have not been replayed on stored data.

The daily profile counts are already stored, so both options can be replayed on past days at no cost before anyone decides.

### Recommendation

Option A, on one condition: the replay has to show that its movement is real and not only noise in Google's estimate. The replay should run both options over the stored counts since 26 October and put them through the six checks every new input passes (`npm run trial`). The day-to-day noise matters because Google's estimate is known to be unstable: in September the same role read about 50 on one day and about 40,000 on the next. If option A only follows noise, the honest answer is that this input is not good enough, and a replacement is needed, not a new formula.

### The second problem: three inputs, one supplier

Google Jobs, LinkedIn and Google Trends all come through one company, DataForSEO. When it refused the login on 13 November, all three went dark for six days.

A second source gives one of two things, and they should not be confused. A **stand-in** asks the same question through another company, so the reading survives an outage. A **replacement** asks a different question, so it is a new input with its own history and its own scale. Mixing two suppliers' numbers in one series without a rule would create jumps that mean nothing.

Prices below were read on the suppliers' own pages on 28 December 2026. Free and official sources come first.

| Source | For which input | Cost for our use | What it is good for | What stands in the way |
|---|---|---|---|---|
| [Google Trends API](https://developers.google.com/search/apis/trends) (official) | Google Trends | The page gives no price | The best candidate. The official source, five years of history, and one steady scale in place of a new 0 to 100 scale on every request | An early test version. Krish would have to apply, and Google chooses who gets in |
| [Companies House](https://developer-specs.company-information.service.gov.uk/guides/rateLimiting) (official, UK) | A replacement for part of LinkedIn | The page gives no price; 600 requests every five minutes | A register, so counts are exact | Measures new companies in the UK, not people on LinkedIn. A new input for a US-weighted index |
| [Reed jobs API](https://www.reed.co.uk/developers/jobseeker) (UK job board) | A replacement for part of Google Jobs | The page gives no price; a free sign-up for a key is offered | Real job adverts from one board, up to 100 a page | UK only, and the index's job searches are US |
| [Brave Search](https://api-dashboard.search.brave.com/documentation/pricing), already used here | LinkedIn stand-in | $5 for 1,000 searches with $5 of credit a month. Four searches a day is about $0.60 a month | Already connected, and independent of Google | It gives a page of results and no total. The earlier version of this input sat at the page limit and was retired for that on 26 October |
| [SerpApi](https://serpapi.com/pricing) | Stand-in for all three | Free up to 250 searches a month. Jobs and Trends need about 210. Adding LinkedIn makes about 330, which is the $25 a month plan | One connection would cover the whole outage | The company this index left in August 2026 when its allowance ran out. It reads the same Google pages, so it protects against an outage at DataForSEO and not against Google changing. The price page does not say that every plan includes Jobs and Trends, so check first |

Ruled out: [Google's Custom Search API](https://developers.google.com/custom-search/v1/overview) is closed to new customers and ends for existing ones on 1 January 2027. Adzuna is already an input of its own, so it cannot also stand in for Google Jobs.

**Recommendation.** Apply for the Google Trends API now, because it costs nothing to ask and is the only official source for one of the three. For Google Jobs and LinkedIn, collect SerpApi beside DataForSEO in the test lane for 28 days, starting on the free plan with Jobs only, and compare the two. Whether it may stand in, and by what rule, is a method decision to take on that evidence.

### Replay result, 30 December 2026

Krish approved the replay on 30 December. It read stored rows only, and nothing published changed.

**LinkedIn: option A fails its condition.** The usable record is short. Until 12 November most rows held about 50, the number of results on one page. Real totals begin on 22 November, and all four roles answer from 10 December. Since then the counts have climbed almost in a straight line: the CFO count grew 1.8% a day, with 2.8% of noise around the line. Any steady climb scored against its own past sits near 66, whatever its speed. Option A's vote did exactly that: 66 to 66.5 from 18 to 30 December. Its small daily changes are noise.

**Option B moves slowly and in the right direction.** With each role held at its last answer for up to seven days, the vote runs from 81.3 on 10 December to 83.5 on 30 December, and the largest role scores 91. It would lower the index by about 1.1 to 1.3 points before linking. Neither option shows that the number of fractional leaders is really growing 49% in 25 days, which the CFO count implies. Google's estimate may be measuring Google. Option B repairs the scale. It does not prove the input.

**Adzuna: hold each missing role at its last answer for up to seven days.** The input averages whichever roles answered, so its vote changes when a role goes missing. All 66 days from 26 October to 30 December then have all six roles.

| Over those 66 days | As published | Roles held |
|---|---|---|
| Adzuna vote, range | 29.0 to 77.5 | 45.7 to 53.8 |
| Adzuna vote, average daily change | 8.6 | 0.4 |
| Index, average daily change | 1.6 | 0.8 |
| Index, average level | 47.3 | 47.4 |

About half of the index's daily movement came from which Adzuna roles answered. The average level does not change. The CFO role still scores 100, because its count is above that formula's ceiling too. This rule does not repair that.

**Google Jobs: not ready for a ruling.** The deeper trial version, with roles held, runs from 49.8 to 63.7 against 34.3 to 44.7 for the live one. It would raise the index by about 2.8 points before linking, and it still has to pass the entry gate.

**Recommendation, replacing the one above:** option B for LinkedIn and the seven-day role hold for both LinkedIn and Adzuna, in one new method version from Monday 11 January 2027. Not yet done: the linking offset, the six entry checks on the new scores, and the code.

### What Krish has to decide

1. Done on 30 December: the free replay of options A and B on the stored counts.
2. Ruled on 30 December: option B, with missing roles held, built for Monday 11 January 2027. He ruled the same day that it goes live, on the entry checks in section 8. The streak can only start once this input moves again. To finish 30 days by 15 February 2027 it has to start by 17 January, so a seam after that date misses the target.
3. Whether to apply for the Google Trends API. The application is made in his name.
4. Whether a second supplier may be collected in the test lane, and with what monthly limit. Recommended: SerpApi's free plan, $0.
5. Whether a stand-in may ever count towards the published index on a day the first supplier fails, and if so how the two are put on one scale.

## 8. Method v3: the entry checks, and how it goes live

**Status, 30 December 2026:** Krish ruled that it goes live on Monday 11 January 2027, on the entry checks below. It is built, tested and switched off until its link is measured on 10 January. Migration 034 was applied to production on 30 December. Until `V3_LINK` in `supabase/functions/_shared/fwi-method.ts` is set, every date is calculated by method v2. Published readings stay as they are in either case.

From Monday 11 January 2027, method v3 changes two rules:

1. A LinkedIn profile count is scored on a log scale that reaches 100 at 1,000,000 profiles, in place of 10,000. The score is worked out from the stored count when the vote is calculated, so no stored row changes.
2. A role that does not answer keeps its own last answer for up to seven days: CFO, CMO, CTO and COO for LinkedIn, and those four plus CRO and interim CEO for Adzuna. A reading names each held role and the date of its answer in its stored record.

### Entry checks on the 28 published days from 3 to 30 December

`node scripts/seam-v3.mjs` prints these from public data. It keeps every published vote and changes only the two inputs above.

| Check | LinkedIn, new scale | Adzuna, roles held |
|---|---|---|
| 0. It measures what it claims | Not shown. No sample of the matched profiles has been reviewed, and a count that grows 49% in 25 days is probably not all real people | Not reviewed. The searches are unchanged |
| 1. At least 28 days of dated answers | Pass: 40 days | Pass: 66 days |
| 2. Every role moved, and none at 100 | Pass | **Fail:** the CFO role scored 100 on 17 of the 18 days it answered, and the CRO role never moved |
| 3. It adds information (below 0.8 against every other input, on 7-day changes) | Pass, on thin evidence: 0.71 with Google Trends, from 13 pairs of days | Pass: 0.48, from 59 pairs |
| 4. It is not a series held out for validation | Pass | Pass |
| 5. Impact measured | Below | Below |
| 6. Krish rules | Yes, 30 December | Yes, 30 December, knowing check 2 fails |

Both inputs already vote, so a failed check does not remove either one. The Adzuna failure is there today under method v2, and method v3 does not repair it.

| Impact over the same 28 days | Method v2 | Method v3 |
|---|---|---|
| Index, average daily change | 1.6 | 0.6 |
| Adzuna vote, average daily change | 9.8 | 0.3 |
| LinkedIn vote, average daily change | 0 | 0.3 |

The whole-number index would have differed on 20 of the 28 days. The largest difference was 5 points, on 13 December: 48 in place of 53. The link measures -8.2 points on this window, against -9.5 now. That is a preview. The final link uses 14 December to 10 January.

### Going live

The link cannot be final before the reading of 10 January is published at about 06:00 UTC, and the release has to be out before the run at 06:00 UTC on 11 January. In this order:

1. Done on 30 December: migration `034_method_v3.sql` is applied to production. It accepts everything the earlier one accepts, so method v2 keeps publishing.
2. After the 10 January reading is published, run `node scripts/seam-v3.mjs`. It must print FINAL LINK. Copy the record into `V3_LINK`.
3. In the same release, update `api/_release.ts`, `public/openapi.json`, `public/product-truth.json`, `public/llms.txt`, the method page and the changelog. `scripts/method-switch.test.mjs` fails until each one carries the new method. The changelog entry is headed "11 January 2027: method v3" and states "Fixed on 10 January 2027: N points, measured over the 28 published days from 2026-12-14 to 2027-01-10".
4. Merge, then confirm that the edge functions deployed.
5. On 11 January, read back the reading, its method and its band.

**If the release misses 06:00 UTC on 11 January, do not switch it on that day.** The day would already hold a v2 reading, which readers would then reject. Move the seam to Monday 18 January: change the date and the window in the method module, the migration and the tests, and measure the link again. That is one day after the last start that lets a 30-day streak finish by 15 February.

**To undo it after it is live,** publish a new dated method. A return to v2 is refused by the database, because it would break the linked series.
