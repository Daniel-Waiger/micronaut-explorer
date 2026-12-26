// The Guide step: an in-app user guide / searchable wiki. Pure static
// content plus a client-side text filter -- no store reads, no engine
// calls -- so it renders identically for everyone and can never disagree
// with the app's actual behavior by depending on state. Built with
// createElement/textContent only (shell.js's rule; the content is authored
// here, but the discipline is uniform across the app).
//
// Placed LAST in main.js's steps array so it stays permanently reachable in
// the step nav for discoverability, even though Home (zen-planner Phase 1)
// is now the deliberate landing page and the more prominent entry point to
// the walkthrough this page also offers.
//
// "Wiki with snapshots" (zen-planner Phase 5) shipped as SEARCHABLE text,
// deliberately WITHOUT embedded raster screenshots -- two real reasons, not
// a shortcut: (1) this app is architecturally zero-dependency with no image-
// asset pipeline (see app.css's own header comment on the Home step's
// thumbnails using emoji glyphs for the identical reason), and (2) a
// screenshot of a UI that is still actively changing goes stale immediately
// and silently -- exactly the content-rot risk this codebase's own
// curatedBy/curatedAt discipline (engine/spectra.js) exists to avoid for
// spectral data. If real screenshots are wanted later, they need a
// deliberate capture-and-refresh process, not a one-time embed here.
//
// Deliberately describes the workflow and concepts, not a numbered tutorial:
// the app is usable outside-in. The optional guided example is a separate
// aid, its length tied to PRIMARY_WORKFLOW via engine/workflowProgress.js's
// describeWalkthroughLength() (currently five-step); Guide remains reference
// material, not one more step in that walkthrough. Note this "five-step"
// names the example WALKTHROUGH, a different five from the Review execution
// LADDER described in the manual (glossary-faq.html / review-exports.html).
//
// The walkthrough-start gate below shares core/appController.js's
// isExampleOrigin(origin) rather than re-deriving the example/template
// equivalence here (see that module's own comment): an opened example is
// retagged 'template' the moment it lands in the store, so a literal
// `origin === 'example'` check can never open. ui/walkthrough.js's
// completion-screen "Use as template" action already routes through
// appController.js's isExampleOrigin-guarded adoptExampleTemplate, so it
// needs no separate check of its own here.
//
// The example can now only be OPENED from the practice tab (?demo=1) --
// openExampleStudy (core/appController.js) refuses to run outside it -- so a
// study on THIS tab that is not already example-origin can never turn into
// one by clicking Start here. The non-example fallback below therefore
// carries a second action that opens the practice tab (ui/newTab.js), so the
// walkthrough stays reachable from Guide instead of quietly becoming
// unreachable the day the in-tab example was removed.

import { isExampleOrigin } from '../../core/appController.js';
import { describeWalkthroughLength } from '../../engine/workflowProgress.js';
import { openInNewTab, SANDBOX_URL } from '../newTab.js';

/**
 * A titled, searchable section: an <h2> plus whatever nodes `build(container)`
 * appends. Returns `{ container, title }` so the search filter below can
 * test the section's own rendered text rather than a hand-maintained
 * duplicate keyword list that could drift from the actual content.
 */
function section(parent, title, build) {
  const container = document.createElement('div');
  container.className = 'guide-section';
  const h = document.createElement('h2');
  h.className = 'guide-heading';
  h.textContent = title;
  container.appendChild(h);
  build(container);
  parent.appendChild(container);
  return { container, title };
}

function para(parent, text) {
  const p = document.createElement('p');
  p.className = 'guide-para';
  p.textContent = text;
  parent.appendChild(p);
}

/** A definition-style list: each item is [term, description]. */
function defList(parent, items) {
  const dl = document.createElement('dl');
  dl.className = 'guide-deflist';
  for (const [term, desc] of items) {
    const dt = document.createElement('dt');
    dt.textContent = term;
    dl.appendChild(dt);
    const dd = document.createElement('dd');
    dd.textContent = desc;
    dl.appendChild(dd);
  }
  parent.appendChild(dl);
}

function bullets(parent, items) {
  const ul = document.createElement('ul');
  ul.className = 'guide-list';
  for (const item of items) {
    const li = document.createElement('li');
    li.textContent = item;
    ul.appendChild(li);
  }
  parent.appendChild(ul);
}

function guideGuidedStatus(guidedStatus, getGuidedStatus) {
  const status = typeof getGuidedStatus === 'function' ? getGuidedStatus() : guidedStatus;
  return status && typeof status.status === 'string' ? status.status : 'not-started';
}

export const guideStep = {
  id: 'guide',
  title: 'Guide',
  render(main, store, {
    guidedStatus,
    getGuidedStatus,
    onStartGuided,
    onResumeGuided,
    onRestartGuided,
    onExplainGuided,
    // Defaulted here, same pattern as ui/steps/home.js's render(): the real
    // app always gets a working opener with no wiring required, while a test
    // can inject its own spy in place of this default to assert the URL
    // without a real browser (ui/feedbackHandoff.js:111's onOpen precedent).
    onOpenExampleTab = openInNewTab,
  } = {}) {
    main.textContent = '';

    const heading = document.createElement('h1');
    heading.className = 'step-heading';
    heading.textContent = 'Guide';
    main.appendChild(heading);

    // isExampleOrigin (core/appController.js) accepts BOTH 'example' and
    // 'template': openExampleStudy retags the opened example 'template' the
    // moment it lands in the store, and nothing in the current app ever
    // writes the older 'example' tag into a live store, so checking for
    // 'example' alone would make Start permanently unreachable.
    const isExample = isExampleOrigin(store.get().meta?.origin);
    const guideStatus = guideGuidedStatus(guidedStatus, getGuidedStatus);
    // isExample gates the WHOLE walkthrough action set, not just Start.
    //
    // Gating only Start (the first shape of this change) left a real hole:
    // `paused` and `completed` were tested FIRST, so a non-example study still
    // offered "Resume example walkthrough" / "Restart example walkthrough" --
    // buttons that would run a tour OF THE EXAMPLE over somebody's own work,
    // in the very tab this change exists to keep the example out of.
    //
    // That is not a pre-existing wart, it is new: before the practice tab, an
    // `active`/`paused` record implied the example WAS loaded in this tab,
    // because opening it in place was the only way to start a walkthrough at
    // all. Now the example is never here, so any progress record surviving in
    // this tab -- and upgrading users keep theirs, since the real scope's key
    // is the unprefixed one it always was -- is guaranteed to describe a study
    // the walkthrough was not written for. One check at the top is what makes
    // "the walkthrough only runs on the example" true for every status rather
    // than for one of them.
    const walkthroughLength = describeWalkthroughLength();
    const guideAction = !isExample
      ? {
          label: 'Explain the workflow',
          callback: onExplainGuided,
          title: 'Open a contextual explanation without changing your study or walkthrough progress.',
          offerPracticeTab: true,
        }
      : guideStatus === 'paused'
        ? {
            label: 'Resume example walkthrough',
            callback: onResumeGuided,
            title: `Resume the optional ${walkthroughLength} example walkthrough without changing this study.`,
          }
        : guideStatus === 'completed'
          ? {
              label: 'Restart example walkthrough',
              callback: onRestartGuided,
              title: `Restart the optional ${walkthroughLength} example walkthrough from its first step.`,
            }
          : guideStatus === 'not-started'
            ? {
                label: 'Start example walkthrough',
                callback: onStartGuided,
                title: `Open the optional ${walkthroughLength} example walkthrough without changing this study.`,
              }
            : {
                label: 'Explain the workflow',
                callback: onExplainGuided,
                title: 'Open a contextual explanation without changing your study or walkthrough progress.',
              };
    const guideButton = document.createElement('button');
    guideButton.type = 'button';
    guideButton.className = 'copy-button guide-tour-button';
    guideButton.textContent = guideAction.label;
    guideButton.title = guideAction.title;
    guideButton.addEventListener('click', () => {
      if (typeof guideAction.callback === 'function') guideAction.callback('guide');
    });
    main.appendChild(guideButton);

    // The walkthrough is otherwise unreachable from this study: Explain
    // talks about it, but nothing on this page can start it. Opening the
    // practice tab (its own storage, ?demo=1) is the one thing that still
    // can.
    if (guideAction.offerPracticeTab) {
      const practiceTabButton = document.createElement('button');
      practiceTabButton.type = 'button';
      // Deliberately NOT carrying .guide-tour-button: that selector names the
    // ONE button whose label reports the walkthrough's state, and both the
    // browser suite (tests/test_e2e_flows.py) and guideStep.test.js read it
    // with a first-match query. A second element wearing it would make those
    // reads depend on DOM order. Styling comes from app.css listing this
    // class alongside .guide-tour-button instead.
    practiceTabButton.className = 'copy-button guide-practice-tab-button';
      practiceTabButton.textContent = 'Try it in a practice tab';
      practiceTabButton.title = 'Open a finished example study in a separate practice tab, saved separately from your own study, where the guided walkthrough can run.';
      practiceTabButton.addEventListener('click', () => onOpenExampleTab(SANDBOX_URL));
      main.appendChild(practiceTabButton);
    }

    para(
      main,
      'Micronaut Planner helps you plan a study before collecting data: describe what you are measuring, then plan comparisons, controls, acquisition, and files. A study contains measurements; each measurement has its own Samples & design, Acquisition, and Data plan, while Review considers the whole study. Everything runs in your browser — no upload, no install, no account. The optional guided example covers Study map through Review; this Guide is reference material, not another guided step.'
    );

    // --- Search (zen-planner Phase 5's "searchable wiki") -----------------
    // Filters whole SECTIONS by a case-insensitive substring match over each
    // section's own already-rendered text -- one real search over the
    // content that is actually on screen, not a second, hand-authored
    // keyword index that could silently drift from it.
    const searchRow = document.createElement('div');
    searchRow.className = 'guide-search-row';
    const searchInput = document.createElement('input');
    searchInput.type = 'search';
    searchInput.className = 'field-input guide-search-input';
    searchInput.placeholder = 'Search the guide (e.g. "controls", "provenance", "schedule")';
    searchInput.setAttribute('aria-label', 'Search the guide');
    searchRow.appendChild(searchInput);
    main.appendChild(searchRow);

    const searchEmpty = document.createElement('p');
    searchEmpty.className = 'proposals-empty';
    searchEmpty.textContent = 'No sections match that search.';
    searchEmpty.hidden = true;
    main.appendChild(searchEmpty);

    const sections = [];
    function trackSection(entry) {
      sections.push(entry);
      return entry;
    }

    function applySearch() {
      const query = searchInput.value.trim().toLowerCase();
      let anyVisible = false;
      for (const { container } of sections) {
        const matches = query === '' || container.textContent.toLowerCase().includes(query);
        container.hidden = !matches;
        if (matches) anyVisible = true;
      }
      searchEmpty.hidden = anyVisible;
    }
    searchInput.addEventListener('input', applySearch);

    // --- Content ------------------------------------------------------

    trackSection(
      section(main, 'The steps', (c) => {
        para(
          c,
          'For a guided example, start at Study map — it can open, resume, or restart the optional ' +
            `${walkthroughLength} example walkthrough. This list is a quick reference for what each ` +
            'step in the left nav means. Use the steps in any order — the app works outside-in — ' +
            'and note a study can hold several measurements, switched with the tab row at the top.'
        );
        defList(c, [
          ['Study map', 'Whole study: question, system or material, comparison structure, measurements, and experimental unit.'],
          ['Research brief', 'Whole-study narrative plus the active measurement’s readout, specimen, and intended observation.'],
          ['Measurements', 'Measurement list, names, and reusable comparison labels.'],
          [
            'The open measurement',
            'Whichever measurement you opened, in three sections on one page: Samples & design ' +
              '(groups or factors, independent and technical replicates with their totals, and conditions; ' +
              'replicates can be marked as not applicable; each row is one planned file; you can give each ' +
              'independent unit its own ID and list the controls you plan to run), ' +
              'Acquisition (asks for the modality first, then offers ' +
              'the settings lists and checks that fit that technique family; add your own list items ' +
              'with “Add your own…” and manage them under Settings; more than one objective can be chosen, and ' +
              'the filename’s magnification is taken from it only when exactly one is; the fluorophore panel, spillover ' +
              'check and stain-control suggestions appear only for fluorescence techniques), and Data ' +
              'plan (filename template and fields, plus the bench-schedule .ics export). Rows that would be ' +
              'saved under the same filename are an error.',
          ],
          ['Review', 'Whole-study summary: study map, file checks (filenames and exports, not scientific validity), controls, planned files, and “Before the full study: a general checklist”.'],
        ]);
      })
    );

    trackSection(
      section(main, 'Getting started', (c) => {
        bullets(c, [
          'Choose “Plan my study” to start your own Study map, or “Explore a completed example” to inspect the oregano plan. The example is not your data.',
          'The example opens in a separate practice tab of its own, so the study you are working on is not replaced, moved, or closed -- it stays open in the tab you came from. Close the practice tab when you are done with it.',
          'You do not have to answer everything. Fields you skip are simply marked as not set; ' +
            'the app still produces whatever it can from what you have entered.',
        ]);
      })
    );

    trackSection(
      section(main, 'Key ideas', (c) => {
        defList(c, [
          [
            'Measurement',
            'One observation or analysis used to answer the study question — its own readout, specimen, modality, and settings. In some fields, a measurement is called an assay.',
          ],
          [
            'Groups',
            'Your experimental groups (e.g. control, treatment), such as CTL vs. OPP. Set once, per measurement, on that measurement’s Samples & design; “copy to measurements that have none” reuses them elsewhere without overwriting a measurement you have already customized. A study that compares needs at least two conditions in each measurement (group levels times factor levels). A study with no comparison may have none.',
          ],
          [
            'Statuses',
            'Each measurement has three. Definition (Draft, Deferred, Defined): does it have a name and a ' +
              'readout. Plan (Plan open, Needs a decision, Plan decided): are the decisions the app tracks ' +
              'made (two conditions when comparing, biological replicates, modality); it does not judge ' +
              'whether the design is adequate. File checks (Not checked, Blocked, Needs review, Checks ' +
              'pass): filename and export checks; they do not check scientific validity. An acquisition date or sample ID that can be assigned later does ' +
              'not hold them at “Needs review”.',
          ],
          [
            'Readout',
            'What you are measuring. Pick the closest general kind of readout or add your own ' +
              'wording. A few readouts have specific control suggestions; for the others, list the ' +
              'controls your protocol needs.',
          ],
          [
            'Controls',
            'The app proposes readout-specific controls, plus stain and label controls for ' +
              'fluorescence measurements, with a reason for each — rules propose, you dispose. ' +
              'An empty controls list is never shown as silence, so “no controls needed” is never ' +
              'assumed for you. For fluorescence, the “Antibody labelling” question in Acquisition ' +
              'decides the antibody controls; a secondary-only control is suggested for indirect labelling ' +
              'only. Your own list (“Controls you plan to run”) is shown under “Planned by you”.',
          ],
          [
            'Provenance',
            'Every field is tagged by where it came from (your input, an example default, a ' +
              'derived value). A weaker source never overwrites something you set.',
          ],
          [
            'The planner never calls a model',
            'Everything here is deterministic and works with no model at all. Micronaut can hand ' +
              'you a prompt to paste into whatever LLM you already use, but nothing a model ' +
              'replies is read back into your study — you stay the only author of every field.',
          ],
        ]);
      })
    );

    trackSection(
      section(main, 'What you get out', (c) => {
        bullets(c, [
          'A consistent set of planned filenames for every condition in the design.',
          'A visual study map (Review) you can download as an SVG.',
          'An exportable study document (Markdown) and a print / save-as-PDF view.',
          'A file manifest (CSV) — one row per planned filename with its group, factors, and ' +
            'replicates — and a full raw-data dump (JSON) of the study document, both on Review.',
          'A bench card per measurement (Review) — a compact, print-oriented single-measurement summary: ' +
            'acquisition settings, channels (for fluorescence), controls with their reasons, and two ' +
            'worked filename examples.',
          'A bench schedule (.ics, Data plan) built from your own timing answers — imports into ' +
            'Google Calendar, Outlook, or Apple Calendar with no login. Mounting and acquisition times are ' +
            'multiplied by the number of samples; it starts on your saved date (tomorrow if there is none ' +
            'or it has passed) and fills 09:00–17:00 days, weekends included.',
          'A copy-paste prompt for your own LLM (Review) — the study as JSON, ground rules that keep ' +
            'the model from inventing a domain fact, and the decisions Micronaut can tell you have ' +
            'not been made yet, so the model reviews your real gaps. It is one-way: read the reply ' +
            'and act on it yourself.',
          'Research brief “Scan description” looks for dates (written YYYY-MM-DD), magnifications, ' +
            'replicate counts and known labels such as marker names, and quotes the text it matched. ' +
            'A replicate count is read only when the wording says these are independent units ' +
            '(“3 mice per group”, “4 biological replicates”) or technical repeats. Anything that ' +
            'could mean two things is listed for you to decide. Everything else stays narrative, ' +
            'and nothing becomes a structured field until you accept it.',
        ]);
      })
    );

    trackSection(
      section(main, 'Saving your work', (c) => {
        para(
          c,
          'Your work is autosaved in this browser, so a refresh restores it. Local storage is a ' +
            'convenience, not a safe record — it can be cleared by the browser, is not shared ' +
            'between machines, and is lost in private/incognito windows. To keep a restorable ' +
            'copy, use “Project backup (.micronaut.json, importable)” on the Settings step — ' +
            'Review’s downloads are reports for reading, not files you can import back in.'
        );
      })
    );

    trackSection(
      section(main, 'This is an alpha', (c) => {
        para(
          c,
          'This is an early preview shared for feedback. It is a planning aid, not a validated ' +
            'instrument model — always confirm real acquisition settings at the microscope. The ' +
            'built-in guidance content is still being reviewed by a microscopy specialist, so ' +
            'treat specific wording as provisional.'
        );
        para(
          c,
          'Found something wrong, or missing? Use “Copy feedback report” in the header — it copies ' +
            'the current step, your browser, and your full study as text, ready to paste into an ' +
            'email or a GitHub issue. “Open GitHub issue” next to it copies that same report, then ' +
            'opens GitHub’s new-issue page labeled feedback — the link itself carries no feedback, ' +
            'browser details, or study data, so paste the copied report into the issue yourself. ' +
            'If your browser blocks the copy, the button still opens GitHub and offers a download ' +
            'of the report instead, so you can attach it. Neither ever sends anything on its own.'
        );
      })
    );

    const manualPara = document.createElement('p');
    manualPara.className = 'guide-para';
    manualPara.append('This page is a quick reference. For a longer, step-by-step walkthrough of every screen, see the ');
    const manualLink = document.createElement('a');
    manualLink.href = 'manual/index.html';
    manualLink.target = '_blank';
    manualLink.rel = 'noopener noreferrer';
    manualLink.textContent = 'full user manual';
    manualPara.append(manualLink, ' (opens in a new tab).');
    main.appendChild(manualPara);
  },
};
