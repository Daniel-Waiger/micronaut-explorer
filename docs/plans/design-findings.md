# Design findings and objectives list

Date: 2026-12-26. Run: `design findings 2026-12-26` (CMA scheme).
Authoritative per-task scope and verification text:
`docs/plans/design-findings-task-graph.json`.

Owner request: "fix the larger design findings next, and make the objectives as
a list too". The findings are the ones the 2026-12-25 review reproduced and the
two earlier runs left open (see `TASKS.md`).

## Decisions taken in this plan

**Objectives.** Read as: a multi-choice checkbox list, like light sources and
detectors, because a measurement often uses more than one objective. The
filename's magnification is taken from the objective only when exactly one is
chosen.

**What the statuses mean.**

| Status | Before | After |
|---|---|---|
| Plan, top value | "Ready to acquire" whenever no decision was listed | "Plan decided"; a comparison needs two conditions (factors count), and a replicate count must be valid |
| Definition, deferred | "Provisionally defined" | "Deferred" |
| Third scope | "Conformance" | "File checks" |
| Header chips | three unlabelled chips | each prefixed with its scope, with a tooltip saying what it does and does not judge |
| Export checks | any open item, including a date or sample ID that can only be known later, held the study at "needs review" | later-assignable placeholders are listed but no longer count |

**File plan.** An optional ID per independent unit (one condition × one
biological replicate). A file uses its unit's ID when set, otherwise the
measurement's Sample ID. Two rows that would be saved under the same filename
are an error (today `ctrl` and `CTRL` collide silently).

**Controls.** One question, "Antibody labelling", decides the antibody
controls; a secondary-only control is suggested only for indirect labelling.
When antibody use is not stated the Controls block says so. The
fluorescence-minus-one rule is reworded for imaging. The user can list their
own controls, which appear in Review and exports.

**Research brief scan.** A replicate count is suggested only when tied to a
unit word (`3 mice per group`, `4 biological replicates`); `n = 200 cells` or
`in triplicate` is listed for the user's decision instead. Magnification
ignores wash and buffer contexts (`washed 3x`, `1x PBS`) and numerical
aperture. Suggestions for replicates can now be accepted. The panel no longer
talks about "model output".

**Schedule.** "Per sample" time is multiplied by samples, not files. The
schedule starts on the plan's date when there is one, and stages are split
across 09:00–17:00 working days.

**Study map.** "Observational study" becomes "No comparison (describes one
condition)". The experimental unit is used to word the replicate totals shown
on Samples & design.

## Tasks

| Wave | Task | What |
|---|---|---|
| 1 | L1 | Objectives as a multi-choice list |
| 1 | L2 | Plan status rules |
| 1 | L3a | Export-check readiness; decisions list de-duplicated, blockers first |
| 1 | L6 | Research brief scanner engine |
| 2 | L3b | Status wording and labelled chips |
| 2 | L4a | File plan engine: unit IDs, filename collisions |
| 2 | L7 | Research brief scan panel wording |
| 2 | L8 | Schedule arithmetic |
| 3 | L9 | Study map and replicate totals |
| 3 | L5 | Controls |
| 4 | L4b | Samples & design page: unit IDs table, own controls |
| 5 | L10 | Guide, manual, release notes |

## Not in this run

- Specialist review of the lists, technique families, spillover numbers and
  control wording (needs the owner).
- New filename parts (timepoint, position) and a configurable template.
- Controls adding their own samples and files to the plan.
- Paired versus independent units across groups.
