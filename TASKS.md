# Open tasks — Micronaut Planner

Last updated: 2026-12-26

> Near-term worklist. `ROADMAP.md` holds the long-range "why"; authoritative
> scope for any listed item lives in its plan doc under `docs/plans/`.

## The one blocker only Daniel can clear

**`FEEDBACK_EMAIL` in `web/src/ui/feedbackHandoff.js` is blank.** Fill it in with
a non-personal shared inbox — **not** a GitHub `@users.noreply` address, which
discards incoming mail — and the Email action appears in Feedback.

Until then the Email action is not rendered at all. It previously built a
`mailto:` with no recipient, which opened an empty compose window: a button that
looked like it worked and silently dropped every message sent through it. Copy,
Download and the GitHub issue path all work with no setup.

This matters more than it looks. A pilot whose goal is "does the flow make
sense?" needs a return channel, or the silence that comes back is
indistinguishable from success.

## Feedback storage (2026-09-03) — shipped

Feedback opened via GitHub now lands with the `feedback` label pre-applied
(`web/src/ui/feedbackHandoff.js`) — GitHub's new-issue form reads `labels` from
its own query string, so this is a static link change, not a server or
integration. Issues opened this way are one filterable group in the repo: the
"folder" a zero-server app can actually have.

**Requires the `feedback` label to exist in the repo** (a label name in the
link is silently ignored if undefined):

```
gh label create feedback --repo Daniel-Waiger/micronaut-explorer --color d93f0b --description "Opened via the app's Feedback page"
```

`docs/plans` note: `web/src/ui/shell.js`'s own header **Copy feedback report**
action goes through the same GitHub path and inherits the label with no
separate change.

## Pilot-readiness restructure (2026-09-03) — shipped

Three commits, each green. See each commit message for the full reasoning.

### One front door
The app had five explanatory surfaces, three able to start themselves on load,
arbitrated by a priority chain in `main.js`. Which one a visitor met depended on
whether they were new, returning, returning after a day, in a fresh tab, or had
pressed Escape — so no two testers would have been describing the same app.

- The onboarding modal is deleted; Home already offered the same two choices in
  the page, and the modal turned Escape into a silent "explore the example".
- The feature tour no longer starts itself (it ran on a first visit and again
  after 24h away). It stays on the header's **Walkthrough** button.
- A first run starts **blank**. It used to start inside the shipped oregano
  study, and an ownership subsystem — banners, read-only exploration, "make a
  copy" — existed only to walk that back. Opening the example is now an explicit
  choice that hands over ordinary editable work.

### The model path is one-way
~2,500 lines of source and ~1,160 of tests went. Nothing a model produces is
parsed back into the study, so the guardrail is now the architecture rather than
a validator. That also removed four of the review's eight lifecycle states, and
with them every abort controller, request generation, and in-flight race.

Kept: the deterministic exact-text scan, and **Review → Copy prompt for your own
LLM** — which now also names the decisions `conformance` and `decisionTriage`
already know are open, so a model reviews the real gaps.

### Nouns, a registry, one page per measurement
Ten routes became five plus three utilities. Samples & design, Acquisition and
Data plan are sections of one measurement page — composed from the existing step
objects, not rewritten. Measurements became a searchable registry. The research
question has one owner again (the Study map). Measurement status is no longer
one overloaded three-word vocabulary — it's three independently scoped axes
(definition, plan, export conformance), each with its own statuses; a
headline badge shows whichever axis isn't yet at its top status, and **Ready
to acquire** now names only the plan axis's top status. See
[docs/plans/status-scopes.md](docs/plans/status-scopes.md) for the full
model.

Old `#/design`, `#/panel`, `#/naming` links still resolve.

## Content authoring (owned by Daniel, not code)

Lives in the knowledge pack (`web/kb/`); see the K-1…K-7 list and the parked
review of `web/kb/advisor.json` wording in [ROADMAP.md](ROADMAP.md).
`web/kb/spectra.json` remains the highest-priority review target — 143 of its 157
entries are now source-cited, 14 remain Claude-drafted, and none has been reviewed
by a microscopy specialist.

## Known and deliberately not fixed

- ~~The browser's automatic `/favicon.ico` request 404s when served from a plain
  static server.~~ Resolved: `web/index.html:23` ships an inline SVG data-URI
  favicon, so no `/favicon.ico` request is made at all (confirmed via the static
  server's access log across repeat page loads).
- `core/onboarding.js`'s `completed` key is now vestigial (the modal it gated is
  gone). The module still serves `experience`, so it stays.

## App review 2026-09-11

Full findings: [docs/plans/app-review-2026-09-11.md](docs/plans/app-review-2026-09-11.md).
Remediation plan/status: [docs/plans/app-review-remediation-task-graph.json](docs/plans/app-review-remediation-task-graph.json).
This run's fixes so far (see `git log --oneline 6524fed..HEAD`): bounded, truthful
autosave-ring protection so it can never starve a slot; the displaced study is
preserved on restore/import instead of silently discarded; scope-aware "Clear all
stored data"; an emptied field is treated as a clear, not a permanent lock, and
copy-groups reports honestly; one fluorophore resolver and a spillover-acknowledgement
model shared by conformance and the Color panel, so Review and the panel agree
and a false lock can be acknowledged and cleared; the Measurement page refreshes
sibling sections and header badges after an edit; Review names every blocker;
non-Latin filename segments are reported instead of silently becoming
UNSPECIFIED; feedback handoff works when the clipboard is blocked; Guide copy,
release notes (0.21.0), README/ROADMAP/manual claims and knowledge-pack wording
corrected; shell toasts queue, the save label ticks, Restore rows are
distinguishable.
A fifth batch (W1–W4, after PR review) fixed the 19 minor/nit follow-ups:
release-notes/manual wording and counts (R3-02/03/08/09/12, V1-N6, R2-14),
pack-level provenance for advisor/controls plus wording and the `pi` alias
(R3-13/15/17, R3-06, R4-18), select placeholders, an ISO date helper, a Study
title field and a skip link (R4-13/19/20, R5-12), one status vocabulary for
nav entry, pill and registry (R4-08), and a pre-existing "Readout: null" on
Review. Still deferred (see the review doc's Appendix B): ECFP/EGFP/mRuby2
spectra records (R3-03 data), per-rule sourcing of advisor/controls numbers
(R3-13), a Study-map step-count mismatch reachable only in one profile
(R4-17), advisor coverage for two-photon and TIRF (V3-N2, partial), and R1-15.

## Spillover rule and open items (2026-12-25) — unreleased

Plan: [docs/plans/spillover-and-open-items.md](docs/plans/spillover-and-open-items.md).

Shipped:

- Spillover: one verdict per dye pair from the detection bands (entered filter, else 30 nm on the
  emission peak) and excitation separation, in place of two peak-distance tests. Blocking pairs
  can be acknowledged (new reason: spectral unmixing); pairs separable by acquiring one channel
  at a time are a note, not an export-check issue.
- The Spectral view and the rule read the same band, so entering a real filter moves both.
- The Study map's readout boxes offer the readout list and keep the readout id in step.
- Advice matches the technique regardless of spelling; notes sit in the section they concern.
- The empty-groups hint follows the study's comparison structure.
- Exports carry the system, experimental unit, comparison and Research brief; the LLM prompt
  lists blocking export checks and names their measurement.
- A dropped decimal point in a label is warned about; any sample-ID format is accepted.
- The user manual describes the app as it now behaves.

## Technique-neutral lists (2026-12-25) — unreleased

Plan: [docs/plans/technique-neutral-lists.md](docs/plans/technique-neutral-lists.md).
Changelog entries are under `[Unreleased]`; no version was cut.

Shipped:

- Technique families and one rule for when fluorescence logic applies
  (`web/src/core/technique.js`).
- Modality first on Acquisition, then per-family setting lists with
  "Add your own…". Added items are saved with the study and managed under
  Settings.
- Fluorophore sections, spillover gate and stain/label controls apply to
  fluorescence only.
- Label and magnification filename parts follow the technique; magnification
  is normalised and taken from the objective.
- "Replicates do not apply" is a recorded answer.
- Generic, extendable readout list.
- Review and exports show the family and settings.
- Technique-neutral checklist, help text and schedule labels.

Follow-ups still open:

- list contents, technique families and the two spillover numbers (20 % share, 50 nm
  excitation separation, in `web/kb/spectra.json`) need a specialist's review
- the control rules and their wording (`web/kb/controls.json`) need a specialist's review
- settings are generic, not tied to an instrument (owner's decision; revisit if wanted)
- characters other than a decimal point dropped from a label (`#`, `/`) are still not reported
- the spillover estimate does not model brightness, detector type or modality, and its curves
  are symmetric bells (real emission spectra have longer red tails)
- the header's next decision follows the map's decisions; a blocking export check leads its
  tier on Review but not the header while map decisions are open
- controls do not add their own samples or files to the plan; there are no filename parts for
  timepoint or position; paired versus independent units across groups is not asked
- a date typed for an acquisition applies to every file of the measurement
- an untouched date box shows today and the Data plan preview uses it, but Review and exports
  show UNKNOWN until the date is entered
- numeric group levels in an imported study are not counted by the two-conditions rule
- controls beyond 30 lines or 120 characters are cut on save without a message
- the scan leaves some phrasings undecided ('zoom 2x with a 63x objective', two dates in one
  sentence, a bare 'from 3 mice')
- calendar events from a schedule file made before this run are not matched when a new file is
  imported

Found and fixed in the end-of-run review:

- an objective saved under an earlier technique leaked into the filename after the modality changed
- a modality typed in a different case ("Confocal") was stored verbatim and lost its advice; typed
  values that match a list item are now stored in the list's spelling
- fluorescence sections, the bench card and help text still said "markers field"

Fixed afterwards on the same branch:

- the sample-ID format rule (three letters + two digits) blocked every export for IDs such as
  `Mouse12` or `M01`; any filename-safe ID is now accepted

## Design findings (2026-12-26) — unreleased

Plan: [docs/plans/design-findings.md](docs/plans/design-findings.md).
Changelog entries are under `[Unreleased]`; no version was cut.

Shipped:

- Objectives are a checkbox list.
- Statuses say what they measure (Plan decided, Deferred, File checks). A comparison needs two
  conditions and a replicate count must be valid.
- A date or sample ID that can be assigned later no longer holds a study at "needs review".
- Optional unit IDs; rows that would share a filename are an error.
- An "Antibody labelling" question decides the antibody controls; users can list their own.
- The Research brief scan suggests a replicate count only when the wording supports it.
- The schedule scales by samples, starts on the saved date and fits working days.
- Plain comparison labels, experimental-unit help and replicate totals.
- Guide, manual, README and release notes describe the above.
