# Pulse Design System

This is the implementation contract for Pulse's public product experience. The source of truth is the rendered application in `src/components/PulseInstrument.tsx`, the look in `src/pulse-look.css` and the dialogs in `src/index.css`; this document explains the intent so future changes do not collapse the product back into a generic dashboard.

## Product idea

Pulse is a public market instrument. The current index, its movement, data coverage, timeline, and six-role view stay visible without sign-in. Explanation is a separate layer. Commercial access is a partner application, not a gate in front of the public index.

The interface follows three evidence levels:

1. **Measured fact:** index level, components, dates, movement, demand for the selected role, and data coverage.
2. **Interpretation:** bounded language that explains what the measured state can support.
3. **Decision cue:** an invitation to combine Pulse with the user's own pipeline, geography, and constraints. It is not financial advice or a prediction.

## Information architecture

| Surface | Job | Access |
|---|---|---|
| Index | Current FWI, 30-day movement, timeline, components, and data coverage | Public |
| My role | Selected role and weekly US posting scores for all six roles | Public. Only a real choice persists on the current device or profile |
| Signals | Role and source observations | Public |
| Interpretation | Cached AI analysis grounded in the latest score observation | Public; unavailable state is explicit |
| Sources | Health, provenance, and methodology limits | Public |
| Ask the Index | One-question, evidence-bounded explanation | Public; origin-restricted and rate-limited |
| Partner access | Founding Benchmark Partner application path | Public application; no self-serve paid tier |
| Sign in | Optional profile, role persistence, and operational API-key management | Authenticated utility |

Sources and methods is one navigation destination. Its page combines live source health with a contextual route into calculation details; the methodology drawer is progressive disclosure, not a second menu item. Responsive secondary views are mounted once and restyled by breakpoint—never duplicated into hidden desktop and mobile DOM trees.

The read-only weekly comparison under My role shows the two periods, scores and measured days for each role. It uses the same evidence as the selected role. Changing sources or having fewer than two observed days in either week withholds the difference. Reading the table cannot change a saved selection.

Role routes (`/fractional-cfo` through `/fractional-ceo`) are crawlable public demand pages. They must describe measured US job-posting evidence, disclose source overlap and missing referral work, and never infer pricing power or prescribe a fee.

## The look

Krish chose this look from pictures on 25 December 2026. Pulse is a sheet of chart recorder paper, and everything Pulse measures is read against one printed scale from 0 to 100. The scale is the picture on every page, so there is no decoration beside it.

- **One scale.** `src/components/scale/scale.tsx` draws the ruler, the five named zones, the printed grid and every mark. The reading, each vote, each day, each role and each source are placed on it by their own value. Nothing on the product has a private axis, except the Signals view, whose rule is centred on the daily mean and says so.
- **The number stands at its own value.** 47 hangs under 47. Near either end it stays inside the sheet, and the small triangle on the ruler keeps the exact place.
- **Marks carry their kind by shape.** A tick is a vote, a dot is a value, a diamond is a pillar, a bar is the band, an upright line is the earlier week. A hollow mark is a carried observation. A zone or a status is always a word with a shape, never a colour.
- **The page frame.** At most 1,520 pixels wide with 40 pixels at each side. From 1024 pixels up there are two columns: a 384 pixel gutter for names and figures (330 below 1280), then 24 pixels, then the sheet. The section names of legal pages, answers, the methodology and the role pages stand in the same gutter.
- **Rules, not boxes.** Sections are parted by a 2 pixel ink line, rows by a 1 pixel line at 22% ink. There are no cards, rounded corners, shadows, gradients, coloured strips or icons in circles.
- **The citation** is a field of ink across the whole page, directly under the reading, with the one Copy citation button.

### Wide desktop: 1024px and above

- One bar at the top: the Fractionl wordmark, Pulse with its band mark, the five views, Ask, then all three resource links at every width. Ask puts the reader in the question box.
- The index reads down the page: title, reading, citation, votes by pillar, seven days, roles, then Ask the Index with facts, explanation and what to consider side by side.
- The first screen holds the title, the reading, its band, its votes, the citation and its button at 1440 by 900. On a screen 800 pixels high or less the title takes one line and the plot is lower, so the same is true at 1280 by 720 and 1024 by 768. A dated reading gives up part of its plot for its extra line.

### Phone and portrait tablet: below 1024px

- A brand bar with a menu, and a bar at the thumb for Index, My role and Ask.
- The number, its band and its votes use the full width. One line under the ticks names them. The level, its band, its change, the coverage and the date follow, then Copy citation, all above the bar at the thumb from 320 by 568 up. A phone 780 pixels high or less takes the title in one line for this, and one 700 pixels high or less, such as an iPhone with its browser bars showing (390 by 664), also takes the smallest number. A dated, overdue or unrefreshed reading puts its notice beside its button and takes the one-line title at every height. At 320 by 568 a dated or overdue reading still needs a short scroll to the button. On a phone on its side the whole number is on the first screen, and the button is a scroll away.
- Every later row keeps its place on the scale at the right. Names never sit on the plot. Zone names stand on two levels above the ruler, clear of every tick.
- My role has its own view with a labelled picker. Keep a first example distinct from a saved choice. Offer **Use as my role** on an unsaved role link.
- **Source status** reports individual inputs. **Sources and methods** explains a reading and how to check it.
- Ask the Index opens as a full-height, focus-managed task surface that follows the visible viewport when the keyboard opens.

The acceptance widths are 320, 344, 375, 390, 412, 430, 768, 1024, 1100, 1200, 1280, 1440, and 1920 pixels. No width may introduce horizontal page scroll, clipped navigation labels, unreachable actions, or hover-only information.

## Brand system

| File | Use |
|---|---|
| `src/assets/fractionl-logo-ink.png`, `public/fractionl-wordmark.png` | The Fractionl wordmark in one flat ink: the app, and the pages built without it |
| `public/favicon.svg` | The Fractionl mark, flat, paper on ink. Every other icon is rendered from it |
| `public/favicon.ico`, `public/favicon*.png`, `public/apple-touch-icon.png`, `public/android-chrome-*.png` | Icons, written by `npm run og:render` |
| `public/og-image.png`, `public/og-image.svg` | The share card for pages with no reading, written by `npm run og:render`. The second address only keeps older links working |
| `api/og.ts`, `api/_card-fonts.ts` | The live share card: the reading on the scale, with its own copy of B612 |

The band mark beside the word Pulse is a reading and its band: the dot is the reading and the bar is the band, as each day is drawn in the seven-day chart, with an upright at each end. The big number is drawn differently: a thicker bar with one upright line through it.

### Colour

Defined once on `:root` in `src/pulse-look.css`.

| Token | Value | Use | Contrast on paper |
|---|---|---|---|
| `--pl-paper` | `#f8dedb` | The sheet: every page background | |
| `--pl-tone` | `#f2ccc6` | The second paper tone: Cooling and Growing, and hover | |
| `--pl-ink` | `#0a1b3d` | Text, rules, marks, fields of ink | 13.3 to 1 |
| `--pl-ink-soft` | `#37416b` | Secondary text | 7.7 to 1 |
| `--pl-red` | `#b9281f` | The printed grid, and an error in words | 4.9 to 1 |
| `--pl-band` | red at 20% | The band, over either tone | |
| `--pl-rule` | ink at 22% | Lines between rows | |
| `--pl-field` | `#fdf1ee` | Text fields | |

There is one ground on every page, with no dark variant, and `color-scheme: only light` keeps form controls and scrollbars on it. Colour never carries a meaning alone.

**On paper** the marks and the scale print, controls do not, and the citation is dark words between two rules. Paper always takes the one-column page, and the page switches to it in `beforeprint` (`usePrinting`), because a later switch leaves a blank sheet at the end. The index prints on three sheets of A4 or Letter. **In a reader's high-contrast colours** the grounds go, every mark is drawn in the text colour and the band in outline. `e2e/look.spec.ts` measures both from pixels.

### Type

One family, B612, at two weights, 400 and 700. It was drawn for reading cockpit instruments, and no other venture uses it. Every figure has the same width, so columns align without a second face.

B612 draws round brackets as square ones, which would turn "(band 42 to 53)" into something a reader cannot copy. Those two characters alone come from Overpass, cut to two glyphs. Both families are under the SIL Open Font License; the files and licences are in `public/fonts`. No page requests a font from another site, and until B612 arrives a local face stretched to its width and line height holds the lines in place. The pages written at build carry the regular weight inside the page, about 29 KB each, because they hold the longest texts and a late face would re-wrap them.

| Role | Size, desktop | Size, phone | Weight | Tracking |
|---|---|---|---|---|
| The reading | 276px | 44% of the width, 136 to 176px | 700 | -0.055em |
| Page title, index | 56 to 88px | 44 to 64px | 700 | -0.042em |
| Page title, every other page | 44 to 68px | 36 to 56px, 28 to 56px on answers and the methodology | 700 | -0.042em |
| Level word (Stable) | 56px | 44px | 700 | -0.04em |
| Section title, large | 44px | 36px | 700 | -0.04em |
| Section title | 26px | 22 to 24px | 700 | -0.025em |
| Lead sentence, citation | 19px, 22px | 17px | 400 | -0.008em, -0.015em |
| Text | 16 to 17px | 16 to 17px | 400 | -0.008em |
| Labels, dates, notes (`--pl-note`) | 15px | 14px | 400 | -0.008em |

Nothing is set under 14px. Everything is in sentence case. There is no italic. Headings balance their lines; running text leaves no word alone on its last line. Use tabular numbers for comparable figures. Check actual glyphs at enlarged text sizes, especially Contracting, three-digit values, unavailable comparisons and source names.

The seven-day reading keeps a row for every UTC day, including gaps. Do not interpolate a skipped observation. On desktop each row also shows that day's votes; on a phone they would crowd the band, so it shows the band and the reading. One line under the chart names each mark. Align figures in each row even when the captions wrap.

Use the approved US scope in the first screen. Show the two dates behind a movement separately from sensitivity to sources on a single date. Describe a default example role as an example. Opening a dated or role link does not save a preference. The historical view keeps the date on the citation and disables current-day questions.

### Plain-language vocabulary

Primary interfaces use familiar language. Technical terms remain available inside expanded details and developer documentation.

| Product language | Technical equivalent |
|---|---|
| Example role or Selected role | Role lens |
| Demand for this role | Role demand |
| Overall hiring demand | Market demand |
| Executive availability | Talent supply or availability |
| Market interest | Culture or market momentum |
| Data coverage | Evidence coverage or data completeness |
| Sources and methods | Methodology and provenance |
| What the data suggests | Interpretation |
| What to consider | Decision cue |

## Interaction rules

- Every control has a visible keyboard focus ring (3px of ink, 3px clear of the control; paper on a field of ink) and a semantic label.
- Mobile primary targets are at least 44px high.
- Dialogs trap focus while open and restore focus to the invoking control when closed.
- Pulse overlays render above the sticky header and mobile navigation. The bottom navigation is removed from the rendered and focus layers while an overlay is open.
- Mobile overlays use `window.visualViewport` when available and `100dvh` as a fallback. Their header and footer stay fixed inside the visible viewport while the content area scrolls independently.
- The viewport includes `viewport-fit=cover` and `interactive-widget=resizes-content`; all fixed mobile actions include safe-area padding.
- Reduced-motion preferences remove non-essential motion.
- Loading, unavailable, stale, and degraded-data states are stated in words; missing values render as unavailable, never zero.
- Ask the Index accepts at most 280 characters, requires a live FWI context, returns `FACT`, `INTERPRETATION`, and `ACTION`, and fails closed when rate control or the live index is unavailable.
- Retain an unsubmitted question across a reading refresh. If a reply is interrupted or the reading changes, leave resubmission to the reader. Never reuse a partial answer as evidence.
- AI text may interpret supplied evidence but may not create market facts, localise a US-scoped reading, call a role comparison a time trend, or turn media attention into pricing power.

### On loading and resizing

Render one chart and one citation control at each width. While a reading is retrieved, or when a role has none, the scale is drawn with nothing on it and the words beside it say why: a pair of dashes at the size of the number read as a bar plotted at 50. A view whose rows are still on their way hides the sections after it until they arrive, and every section below holds its room. An unavailable reading shows the same empty scale without zone names, because an absent reading is not a low one. When the layout changes, preserve any selected manual citation, the chosen role and the unsubmitted question. If the launcher for an open dialog disappears, return focus to the corresponding visible control or to the main region. Reserve the band and chart space while data loads. Do not enable evidence-dependent actions until the reading is verified.

A failed download for one view must leave the surrounding reader usable. Give slow dialogs a close action and support Escape. A manual reload requests fresh assets. Neither a timeout nor a retry should submit a question, change an account or retry a write.

## Change control

Before release, verify the public index, role selection, all navigation states, Sources and Methods, Ask the Index, authentication, and degraded states with keyboard and touch-sized viewports. At 320, 375, 390, and 768 pixels, test a reduced visual viewport that simulates an Android keyboard. The composer, close control, and methods footer must remain visible and tappable, with no bottom navigation above them. Complete a physical Android Chrome and Samsung Keyboard check before calling keyboard behavior production-verified. The portable concept in `design/pulse-deciding-sentence-v1.html` records the wording direction of an earlier design; its look is retired and it is not runtime code.

### Repeatable browser checks

After `npm ci`, use `npm run test:journeys` with Playwright’s matching Chromium or set `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` to an installed browser. It runs every browser test without the picture comparisons, and every pull request runs it. It covers thirteen widths from 320 to 1920 pixels, the overlays, recovery, dates, sources, role comparisons, the partner boundary, interruptions, focus and an axe scan at two sizes. Review the incomplete checks in the test attachments alongside manual keyboard, zoom, contrast, touch and screen reader work. A green scan alone cannot establish accessibility.

The static role and reference pages carry the same type, colours, top bar and frame in one inline style sheet, `STYLES` in `scripts/prerender-roles.mjs`. The dated document (`api/reading.ts`), the badge (`public/embed.js`) and the two emails (`supabase/functions/send-pipeline-alert`, `supabase/functions/send-content-brief`) hold their own copy of the colours: change them together. The badge uses the host page's own font, and an email falls back to a system face. After building, run `npm run test:references` to check their navigation and the public fallback pages. The test opens the generated files with scripts disabled, checks 44px minimum targets and verifies what receives a tap at their centre. It also covers doubled text at a phone width. Links within sentences still need a manual check for contrast and legibility.

For a visual pass, use the browser builds associated with the locked Playwright version. Where installation is permitted, `npx playwright install chromium firefox webkit` obtains them. Run `npm run test:e2e -- --update-snapshots=none` for each `PULSE_BROWSER` value of `chromium`, `firefox` and `webkit`. Run one at a time. The review renderer is Linux Chromium. Inspect its diff at the original size and review the other engines’ attachments. The older Windows images document the earlier design. Re-baseline only after inspecting the current product in that environment. Never update snapshots to suppress a failure.

The fixture server starts on loopback port 3610, rejects reuse and accepts `PULSE_TEST_PORT` for an isolated port. Tests fix the clock, block service workers and external traffic, and use generated public scores and replies. They cannot verify a provider, production account, real payment or a physical keyboard.
