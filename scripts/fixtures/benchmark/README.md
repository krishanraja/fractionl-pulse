# Checkpoints · A private comparison with invented data

A placement director has one decision to make. Should the UK fractional CFO desk examine delays between sending a shortlist and receiving client approval? Check which differences are visible by days 7, 14 and 30, then inspect exactly which searches count. The exercise uses a fixed review date of 22 December 2026. It has no intake, sign-in, payment or publication route. Never use partner files or credentials here.

## Start locally

Use Node 22.24 or Node 24 from the project root. The comparison, server and Node test suite use built-in modules only. Node can print an experimental SQLite warning. No account or environment file is required.

| Command | What it does |
| --- | --- |
| `npm run --silent benchmark:offline > Pulse-Checkpoints.html` | Write a self-contained example to a new file. Download and open it in a browser with JavaScript enabled. A reload resets the exercise. |
| `npm run benchmark:local` | Open a new journal and print its resume command. Visit `http://127.0.0.1:3630/` on the same computer. Use Ctrl+C to stop the server. |
| `npm run benchmark:verify` | Run the synthetic data, journal, restart, separation and local service tests. Temporary exercises created by these tests are disposable. |
| `node scripts/fixtures/benchmark/replay.mjs` | Inspect the quality report for independent, fixed cases in the terminal. |

The offline file contains the permitted simulated results. It needs no connection and stores no changes. Anyone with that file can see the examples again. The loopback server sends one checked comparison at a time. Keep the service on loopback. Anyone able to use it locally can operate the same exercise. Neither version authenticates a buyer. Neither is part of the public website or the Fractional Working Index.

## Take one decision through the example

1. Start with **UK fractional CFO**. Select **7**, then **14**. Both sides start at 10%. At the second checkpoint 20 of 80 searches had reached client acceptance, against 160 of 400. Both sides then gain 25 percentage points by day 30. The first visible difference warrants a look at week two. The figures cannot locate the exact delay.
2. Choose **Check the numbers**. Read all three rows against the original opening counts. The selected row is marked. Check why open and cancelled searches remain in the totals and how the ten peer groups contribute. With a keyboard, Tab to the selected day, then use arrows, Home or End. In a screen reader’s browse mode use Space to activate a choice. Escape closes a sheet and returns focus.
3. Change the comparison at the top. The US fractional CFO example shows a lead, the US fractional CTO example is level, and the UK fractional CTO comparison is withheld. A hidden group has no displayed rate. Switch back to the UK fractional CFO example.
4. Choose **Simulated data** and **Correct four dates**. This case always selects UK fractional CFO, day 30. Inspect **Four dates corrected**. Four existing acceptances moved into week two. The gap narrows from 15 to 10 percentage points with no change to peer counts.
5. Use **Stale feed** and check that the results disappear. **Try again** restores 44 of 80. Repeat with **Missing day**, **Empty submission** or **Connection failure**. A successful retry keeps the latest accepted correction.
6. Choose **Withdraw permission**. Once confirmed, the original exercise stays closed. **Start a new example** creates a separate one, with its original simulated figures. No reader can retract a copy that was already seen.

For a paper handout, select the desk and day, then use the browser’s Print command. The sheet shows the current decision, date, selected counts and an outline around the chosen row. It prints the comparison even if a detail sheet is open. Withheld results print the reason alone. Review the preview before saving. An earlier printout cannot reflect a later correction or withdrawal.

## Operate the journal

Keep the terminal’s most recent resume command. For example, `npm run benchmark:local -- --resume pulse-rehearsal-XXXXXX` needs the exact generated name in place of the example. Reopening depends on that temporary directory, the same local account and unchanged fixture rules. Use one process for a journal. A new process invalidates older pages. Reload the page after restarting. Running without a name starts a different example.

| What happened | What to do and check |
| --- | --- |
| A check stopped part-way through | Reopen the same journal. **Complete the check** finishes the outstanding case. A stale or missing submission still needs **Try again**. |
| The service lost a reply | Use **Check the latest version**. It reads the journal before another change. A missed reply does not prove the change failed. |
| Withdrawal was interrupted | Keep that tab open. Restore the service with the same journal, then **Try withdrawing again** until confirmation. That action can be repeated. Other tabs may still see results until the server receives it. |
| Another tab changed the example | Wait for confirmation or check the latest version. After a new example starts, an old page must explicitly open it. |
| The journal is full | Fourteen completed checks include the initial load of the original case. Switching comparisons and days does not use another check. Withdrawal remains available. Start another example to run further checks. |
| The journal is absent, damaged or from another edition | Stop. No new result can be inferred. Preserve the old journal. A fresh example tests a different history. |
| The port is in use | Check the original terminal before starting another process. A failed bind leaves the existing service alone. |

The maintainer owns local recovery. To roll back, stop the example, close its tabs and return to the previous reviewed source. Keep its journal with the version that created it. No public deployment, data import or database migration is needed. Investigate any unexpected disclosure, inconsistent result or repeated failure before using the example again.

The service page writes the selected book and day, an exercise identifier and any unconfirmed withdrawal marker to tab history or session storage. It never writes counts there. The marker is scoped to the journal. It cannot protect a different tab, a cleared session or a reload if both mechanisms are unavailable. The service checks the version before showing a comparison. A local tab notification and a two-second status check on visible results help clear stale copies. Requests time out after 4.5 seconds. Delivery and suspension can delay an update. A background page clears visible results and rechecks when it returns.

## Browser verification in the full repository

With the locked Playwright tools and browser binaries installed, run `npm run benchmark:browser`. Set `PULSE_BROWSER` to `chromium`, `firefox` or `webkit` to select an engine. For retained evidence, generate the file above, then run `npm run benchmark:browser -- Pulse-Checkpoints.html evidence` in a disposable checkout. The check rejects a different file. Each run uses an isolated output folder and temporary journals. It exercises both the exact file and a loopback service, including lost requests and confirmations, recovery, withdrawal, small screens, keyboard navigation, moving away during a retry, print styles, enlarged text, a reduced viewport and automatic accessibility checks. Physical devices and human testing remain separate.

## What would be needed before intake

The operations lead must verify the specialist firm's identity, controlling group, decision maker, data owner, multiple roles, at least 50 annual engagements, structured first-party records and capacity to take part. Verify US or UK scope and relevant decision. A public reader, an API user and a portfolio owner do not qualify merely through usage. The simplified eligibility fields below describe a hypothetical approved firm. Paying ability and lawful authority require separate evidence.

Before accepting a file, obtain counsel's decision on permitted purpose, sources, lawful basis, minimisation, competition concerns, roles and agreements, retention, deletion, corrections, geography, access, aggregation, secondary disclosure and the release threshold. Confirm authority for every source and period. Agree a canonical match across systems without exposing clients, candidates or people. Test the mapping and a redacted source reconciliation before any new use. The named owner should reject the transfer if permission, completeness or provenance is unclear. Nothing here authorises a transfer.

## Synthetic field guide

| Field | Unit and check |
| --- | --- |
| `mode`, `generated`, `cutoff` | The closed exercise and two UTC dates. Generated on 22 December 2026 for observations through 21 December. |
| `feeds`, `through`, `missingDays` | Exactly one entry per UTC calendar date of the trailing year. Each partner must attest to the cutoff with no known missing day. A day with no mandates still needs a complete feed. |
| `partner`, `group` | A synthetic firm ID and its canonical controlling group. A shared parent counts once. A viewer sees only its firm's book. Its affiliates never enter the pool. |
| `market`, `operations`, `source`, `roles` | UK or US specialist placement firm, marketplace or collective, with several roles in an applicant tracking system, CRM or marketplace. Assignment geography determines the cohort. |
| `annualEngagements`, `specialist`, `dedicatedResearchTeam` | Qualification assertions. Annual volume is independent of the smaller, filtered dataset used here. |
| `rights`, `effective`, `expires`, `active`, `reviewed`, `disposition` | Explicit authority limited to aggregate fill speed, covering the opening and review dates. Expiry is exclusive. Withdrawal stops the exercise. |
| `mandate`, `partner`, `sourceRow`, `origin`, `verified` | One globally matched opening, its firm, stable source key, system of record and verification flag. A shortlist, candidate, invoice or repost never forms another opening. |
| `revision`, `replaces`, `operation`, `observed` | Contiguous positive revision and predecessor, replacement or final removal, and the UTC day the record was checked. A removal must follow a known version. |
| `country`, `role`, `model` | Assignment market, C-suite role and fractional or interim model. The six fixed selections do not overlap. |
| `opened`, `accepted`, `cancelled`, `outcome` | Opening day and either a confirmed acceptance, cancellation or unresolved opening. Fill means a client accepted a placement. It does not require a subsequent start. UTC calendar day zero is the opening date. |
| `currency`, `feeUnit`, `feeBand` | Invented configuration fields. UK uses GBP and US uses USD. Fractional is monthly, interim is daily. Three placeholder bands have no financial meaning. Omit fees from a real fill-speed request unless separately justified. |
| `expectedDays`, `actualDays` | Positive duration, up to 1,095 days here. Actual can be absent and requires completion by the observation date. Neither duration nor fees enter the comparison. |

## Quality and release rules

1. Validate the edition and access first. Reject unknown fields, malformed dates, future evidence, stale partners, calendar holes and conflicting identities. One unverified or missing revision can change the denominator, so pause the entire edition.
2. Coalesce exact repeats. Require a stable mandate, source and complete immutable history. A conflict cannot fall back to a previous row. A tombstone removes the mandate. The release check reconciles version one with the fixed synthetic source register. A subsequent displayed version cannot disappear during the review.
3. Take openings from 22 December 2025 to 21 November 2026 inclusive. Keep a 30-day observation window through 21 December. Include every eligible opening exactly once, including open, cancelled and late cases. An unresolved item needs a dated check through at least day 30. Count client acceptances by days 7, 14 and 30, inclusive, against the same book. Pool mandates across peers. A larger firm can contribute more weight.
4. For the demonstration only, require at least ten own records, at least ten peer records and three independent peer groups. No group supplies more than half of any displayed peer pool. Reapply all peer rules to the four disjoint intervals 0–7, 8–14, 15–30 and all remaining outcomes. Suppress the whole selection if any fails. This prevents reconstructing a small interval by subtracting two cumulative results.
5. Separately require ten independent participating groups and 500 distinct verified accepted engagements from usable comparisons in the trailing year. These commercial conditions come from [the strategy](../../../docs/CORPORATE_STRATEGY.md). The extra simulation rules above have no legal standing. Meeting the numbers grants no release authority.
6. `evaluate` is an operator diagnostic. The restricted view uses `reviewSession`. It checks a fixed reference for this sample, including across new sessions, and pauses changed peer aggregates for re-review. It returns counts for approved choices only. Within a review, withdrawal overrides pending requests.

## Restart and recovery rehearsal

Each static scenario in `replay.mjs` opens a fresh, independent session. They are alternatives for inspection, with no shared permissions or access control. Restarting one of those sessions alone would lose the history of buyer corrections and withdrawals.

The local server uses `journal.mjs` to open a private, temporary SQLite file. The journal holds only the edition checksum and ordered requests for built-in cases. It stores no mandate, firm identity or aggregate. A start hides every count until its matching completion. A new Node process can finish the interrupted request. Each completed case replays through the same review rules in order. An older sample after a correction therefore stays hidden. An earlier withdrawal closes the exercise even if it arrives after the start of a new request. Retrying the same step is harmless. A competing completion cannot finish the outstanding request. The rehearsal permits two passes over the seven cases and always permits withdrawal. The tests discard their temporary files when done.

Missing or inconsistent history withholds the comparison. Checksums detect incidental damage. Someone controlling the file could still restore an earlier copy or start a separate exercise. These checks establish local restart behaviour only. Production would need independent entitlement checks on every read, authoritative withdrawal and release records, cross-edition and cross-buyer disclosure review, separate audit storage, reconciled source totals and authorised deletion. Prior recipients cannot unsee earlier results.

## Read the quality report

The initial sample has 1,328 opening records, no rejected rows, 844 accepted engagements in usable cells and 11 independent groups including the buyer. Three selections can be compared. The other three stay hidden. Missing days, old sources, an empty book, loss of permission or an outage all remove the result.

In the UK fractional CFO sample, 8, 20 and 40 of 80 openings reached acceptance by each milestone. The peer figures are 40, 160 and 260 of 400 across ten independent groups. Both reached 10% by day seven. By day 14 the buyer was at 25% against 40% and by day 30 at 50% against 65%. Four corrected acceptance dates move the buyer to 30% and 55% for the last two milestones. The final difference narrows from 15 to 10 percentage points. All original denominators and peer totals survive the replay.

The sample has eleven contributing groups. The proposed pilot accepts up to ten firms. Five paid pilots would answer a sales question while leaving the standard product below the partner minimum if only those buyers contributed. Even ten firms with 50 acceptances each would need all 500 cases to qualify. In the boundary test, one case opened only 29 days before cutoff left 499 usable acceptances. Both otherwise eligible books stayed hidden. Verify legal rights, independent control, comparable activity and maturity before offering peer figures.

A useful next step is to compare the dates of first shortlist and client approval for cases still open after week one. Brief difficulty, cancellations, geography within each country and sourcing mix may explain differences. The sample establishes neither causation nor economic impact. It supplies no evidence of a market-wide rate, a customer's willingness to pay or any real partner participation.
