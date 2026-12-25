# Technique-neutral planner and extendable lists

Date: 2026-12-25. Run: `technique-neutral lists 2026-12-25` (CMA scheme).
Authoritative per-task scope and verification text:
`docs/plans/technique-neutral-lists-task-graph.json` (this file is the summary).

## Why

Two reviewers (2026-12-25) found that the planner's core assumes one kind of
study: a fluorescence light-microscopy experiment. Markers, fluorophores,
spillover, antibody controls, magnification and laser/pinhole advice are built
in, and other techniques are bolted on. Examples they reproduced: an SEM
measurement is told to run an "unstained / autofluorescence control"; the study
checklist tells every user to "lock exposure, gain, laser power, and pinhole
size"; an AFM measurement is listed as missing "markers" and "magnification"
forever.

Owner direction:

1. No technique-specific framing in the core. Light, electron, scanning-probe
   and other techniques are all first-class.
2. Keep the user in line with pick-lists (objective, laser, detector, …)
   instead of free text.
3. Lists hold **predetermined items, to which the user adds their own**.
4. Lists are **generic per technique family**, not tied to an instrument.

## Design

**Technique family.** `web/src/core/technique.js` maps each modality to a
family: fluorescence light, label-free light, electron, scanning probe,
spectroscopy, other. Stored modality strings do not change. A modality the user
adds themselves is "other" until they pick a family for it
(`acquisition.techniqueKind`). One function, `usesFluorescencePanel(view)`,
decides whether fluorescence-specific logic applies; the page, the export gate
and the control suggestions all call it.

**What follows the family.**

| Part | Before | After |
|---|---|---|
| Acquisition questions | same nine boxes for every technique | modality first; settings lists for that family only |
| Fluorophore panel, spectral view, panel assembly | always shown | fluorescence only (saved channels are kept, not deleted) |
| Spillover export gate | always evaluated | fluorescence only |
| Stain / antibody control suggestions | whenever a marker is typed | fluorescence only, with a sentence saying so otherwise |
| Filename tokens for labels and magnification | always required | required only where they apply |
| Replicates | blank = open decision forever | can be recorded as "do not apply" |

**Extendable lists.** `web/kb/optionLists.json` holds the predetermined items
(marked `claude-drafted`: they need a specialist's review). Items a user adds
are stored on the study in `customOptions`, appear under "Your items" in every
measurement, and are removed from Settings. Single-choice lists use a grouped
dropdown with "Add your own…"; multi-choice lists (light sources, detectors)
use checkboxes with an add box.

| Family | Lists |
|---|---|
| Fluorescence light | objective, light sources / laser lines, detectors |
| Label-free light | objective, detectors |
| Electron | accelerating voltage, detectors / signals, coating |
| Scanning probe | imaging mode, probe / tip, scan size, environment |
| Spectroscopy | objective, excitation wavelength |
| Any | modality, readout |

**Magnification.** With the objective chosen from a list, the filename's
magnification token is derived from it (`63x/1.4 oil` → `X63`). Typed values
are normalised the same way, and the accepted form widens from "X + 2–3 digits"
to "X + 1–6 digits, optional decimal part written as P" (`X5`, `X2P5`,
`X20000`).

**Wording.** "Markers" becomes "Labels / contrast"; help text stops promising
instrument look-ups and tailored suggestions that no code performs; the study
checklist is rewritten without technique-specific settings; the readout list is
generic and a readout with no specific control suggestions is no longer
labelled "not recognized".

## Tasks

| Wave | Task | What |
|---|---|---|
| 1 | T1 | Technique registry, family resolver, assay defaults |
| 1 | S1 | Technique-neutral study checklist text and heading |
| 2 | T2 | Option lists: knowledge pack, engine, study storage |
| 2 | T7 | "Replicates do not apply" as a recorded answer |
| 3 | T3 | Controls: grouped select with "Add your own…", real multi-select |
| 3 | T2b | Settings: manage your own list items |
| 4 | T4a | Question bank: modality first, per-family lists |
| 4 | T4b | Acquisition page wiring; custom items remembered |
| 5 | T5 | Fluorophore sections, spillover gate, stain controls follow the technique |
| 6 | T6 | Filename tokens follow the technique; magnification normalised |
| 7 | T8 | Readout: generic extendable list, shown plainly |
| 8 | T10 | Review and exports show family and settings |
| 9 | T9 | Neutral wording sweep |
| 9 | T11 | Changelogs, README, TASKS |

Sonnet agents execute; the orchestrator reviews the whole diff and drives the
built app at the end.

## Not in this run

- The sample-ID format rule (three letters + two digits) still blocks export.
  (Fixed afterwards on the same branch: any filename-safe ID is accepted.)
- The spillover rule itself (peak distance only; ignores entered filters).
- Per-row sample IDs and dates in the file plan.
- The "Observational study" label and the Study map help examples.
- Instrument-specific lists.
- No version is cut; changelog entries go under `[Unreleased]`.

## Outcome

All 14 tasks landed first try (Sonnet executors). The orchestrator's review then
compared the old and new engines on studies saved by the old app (identical
except the two intended changes: no "unstained control" for SEM, no
labels/magnification nag on a blank study), drove the built app with typed,
hostile and switched-technique inputs, and fixed three things: a stale
objective naming the file after a modality change; a modality typed in another
case losing its advice; leftover "markers field" wording. Final counts: JS
1154 passing, Python 88 passing, build succeeds. Follow-ups are in `TASKS.md`.
