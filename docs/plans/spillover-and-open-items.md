# Spillover rule and open items

Date: 2026-12-25. Run: `spillover rule and open items 2026-12-25` (CMA scheme).
Authoritative per-task scope and verification text:
`docs/plans/spillover-and-open-items-task-graph.json`.

Follows `docs/plans/technique-neutral-lists.md`. Owner request: "fix the
spillover rule next, and other open items" — taken to mean the follow-ups that
run left in `TASKS.md`.

## The spillover rule

**Before.** Two independent peak-to-peak tests per dye pair: emission peaks
under 25 nm apart was a blocking error; excitation peaks under 20 nm apart was
a warning. Curve widths, the detection filters the user enters, and the
relation between the two tests were ignored. Reproduced consequences: Pacific
Orange + AF555 (excitation 155 nm apart) blocked export; DRAQ5 + AF647 was only
a warning; GFP + YFP with non-overlapping filters entered stayed blocked.

**After.** One verdict per pair, from the same schematic curves and detection
bands the Spectral view draws.

1. *Detection band.* Each dye has a band: the filter entered for its channel,
   or, when none is entered, 30 nm centred on its emission peak.
2. *Share of foreign light.* For dye D and the band of dye A:
   `share = area of D's curve inside A's band ÷ (that area + area of A's own
   curve inside A's band)`. In words: of the light collected in A's channel,
   the fraction that would come from D if both were equally bright. The pair's
   score is the larger of the two directions.
3. *Verdict.* Score under 20 %: no flag. Score 20 % or more and excitation
   peaks at least 50 nm apart: a note — acquiring one channel at a time should
   separate them. Score 20 % or more and excitation peaks closer than 50 nm:
   blocks export unless acknowledged (acknowledgement model unchanged, plus a
   new reason, "spectral unmixing").

Both numbers (20 %, 50 nm) are drafted judgement calls kept in
`web/kb/spectra.json` and marked `claude-drafted`. The curves are symmetric
bells; real emission spectra have longer red tails. Brightness, detector type
and modality are not modelled.

Effect on common pairs with default bands (computed from the shipped pack
before writing this plan):

| Pair | Old | New |
|---|---|---|
| Alexa 488 + FITC | blocks | blocks (50 %) |
| GFP + YFP | blocks | blocks (34 %); cleared by entering separating filters |
| AF568 + AF594 | blocks | blocks (45 %) |
| DRAQ5 + AF647 | warning only | blocks (43 %) |
| Pacific Orange + AF555 | blocks | note only (excitation 155 nm apart) |
| DAPI + GFP | none | note only (27 %; excitation 130 nm apart) |
| AF488 + AF568, GFP + mCherry, Cy3 + Cy5 | none | none |

## Other items

| Task | What |
|---|---|
| O1 | Study map readout box offers the readout list and keeps the readout id in step |
| O2 | Advice matches the technique regardless of spelling; notes move to the section they concern |
| O3 | Samples & design groups hint follows the study's comparison structure |
| O4 | Exports carry system, experimental unit, comparison and Research brief; LLM prompt wording and decisions list |
| O5 | Warning when a decimal point is dropped from a label in a filename |
| O6 | User manual brought in line with the app |

Waves: `SP1, O1, O3, O5` → `SP2, O2, O4` → `O6`, then the orchestrator's review.

## Not in this run

- Specialist review of list contents, technique families and the two spillover
  numbers (needs the owner).
- Instrument-specific lists (owner decided on generic lists).
- The larger design findings from the 2026-12-25 review: what "Ready to
  acquire" means, per-row sample IDs and dates, the control-suggestion rules,
  the Research brief scanner's heuristics, schedule arithmetic, status
  vocabulary.

## Outcome

All eight tasks landed first try. The spillover engine reproduces the reference
numbers computed before the plan was written. One acceptance case in the plan
was wrong: GFP 500/20 + YFP 545/20 still scores 20.9 % (YFP's light in the
490–510 nm band) and stays flagged; 495/20 + 545/20 clears it. AF546 + AF568
(27 %) is newly blocking.

Orchestrator additions during review: a thousands separator ("20,000") is not
reported as a lost decimal point; export-check lines in the LLM prompt name
their measurement; the plot caption and the sequential-scanning note no longer
cite the removed excitation-proximity warning; two one-off "equals git HEAD"
tests were removed. Old-versus-new engine comparison on studies saved by the
original app: identical apart from the intended changes.
