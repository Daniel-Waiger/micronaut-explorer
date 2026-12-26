// Global UI shell. Project persistence and readiness are supplied by main.js;
// this module only renders those contracts and routes user actions back out.

import { groupSeedLevels, removeAssay, seedAssayGroups } from '../core/assay.js';
import { shortId } from '../core/ids.js';
import { MAX_STUDY_ROWS } from '../engine/plan.js';
import { COMPARISON_MODE_LABELS } from '../engine/studydoc.js';
import { buildFeedbackReport } from '../core/feedbackReport.js';
import { handoffFeedback } from './feedbackHandoff.js';
import { createIcon } from './icons.js';
import { measurementStatus, measurementStatusLabel, measurementStatusScopedLabel } from '../engine/measurementStatus.js';
import { nextDecisionLabel } from '../engine/decisionTriage.js';
import { IS_SANDBOX, NAV_COLLAPSED_KEY } from '../core/storageScope.js';
import { openInNewTab, SANDBOX_URL } from './newTab.js';

// Maps a measurement status record's `tone` onto the switcher pill's existing
// badge classes (app.css:2947-2954), so the pill and the Measurements
// registry -- both readers of workflowProgress.assays[i].status -- share one
// vocabulary instead of the pill speaking the retired route-state words.
const MEASUREMENT_TONE_CLASS = Object.freeze({
  ok: 'is-complete',
  attention: 'is-needs-attention',
  progress: 'is-in-progress',
  neutral: 'is-not-started',
});

// UNSCOPED on purpose (core/storageScope.js's nsKey is deliberately NOT
// applied here): the practice tab (?demo=1) should look like the user's own
// app, and a remembered light/dark choice carries no study data, so there is
// nothing about it worth isolating per tab. storageScope.js's own SHARED_KEYS
// already treats this exact key as shared, so nsKey(THEME_KEY) would resolve
// to the same unscoped key anyway -- left unscoped explicitly here so that
// fact doesn't have to be re-derived by reading storageScope.js.
const THEME_KEY = 'micronaut.theme';
// SCOPED, unlike THEME_KEY above: nav-collapsed is ordinary per-tab layout
// state, not a preference worth sharing on purpose, so it gets the default
// treatment -- namespaced so collapsing the rail in one tab can never
// silently flip it in the other. The key itself lives in storageScope.js
// (imported above) so persist.js's clearAll sweep and this module can never
// disagree about its spelling (lesson 40).

function readPreference(key) {
  try { return localStorage.getItem(key); } catch { return null; }
}
function savePreference(key, value) {
  try { localStorage.setItem(key, value); return true; } catch { return false; }
}
function routeForWorkflow(id) { return id === 'microscopy' ? 'panel' : id; }
function workflowForRoute(id) { return id === 'panel' ? 'microscopy' : id; }
function stateLabel(state) {
  return {
    'not-started': 'Not started',
    'in-progress': 'In progress',
    'needs-attention': 'Decision needed',
    complete: 'Ready for now',
  }[state] || 'Not started';
}
export function saveLabel(saveState) {
  if (saveState?.status === 'saving') return 'Saving locally…';
  if (saveState?.status === 'failed') return saveState.error || 'Changes are not saved locally.';
  if (saveState?.status === 'unsaved') return 'Not saved locally yet';
  if (!saveState?.savedAt) return 'Saved locally';
  const date = new Date(saveState.savedAt);
  if (Number.isNaN(date.getTime())) return 'Saved locally';
  const seconds = Math.max(0, Math.round((Date.now() - date.getTime()) / 1000));
  if (seconds < 10) return 'Saved locally · just now';
  if (seconds < 60) return `Saved locally · ${seconds}s ago`;
  return `Saved locally · ${Math.round(seconds / 60)}m ago`;
}

// The one absolute-time complement to saveLabel's relative-only vocabulary
// above. saveLabel never needs an upper bound because it is read live off the
// header's own indicator -- the save it describes just happened. A slot in
// Restore is a different animal: it can be seconds old or weeks old, and
// "meta.updatedAt" on a really old slot has no `savedAt` at all (any slot
// written before that field existed) or is stringified nonsense (a corrupted
// or hand-edited record), neither of which is this function's job to notice
// -- it always renders *something* sane, even '' for "say nothing".
// RESTORE_ABSOLUTE_AFTER_HOURS is the cutover from "relative to now" to "a
// real calendar date": past a day, "19h ago" stops being easier to place than
// the date itself, so this trades relative for absolute rather than letting
// the relative count climb into "312h ago" territory.
const RESTORE_ABSOLUTE_AFTER_HOURS = 24;

// `now` is injectable for the same reason appController.js injects its own
// clock: without it these labels can only be tested against the wall clock,
// which means a test asserting an exact string ('45s ago') races the machine
// -- if more than a second passes between the test building its timestamp and
// this function reading Date.now(), the assertion flips to '46s ago' and the
// suite fails for a reason that has nothing to do with the code. That is not
// a hypothetical; it showed up once under parallel load while this was being
// written. Production callers pass nothing and get the real clock.
export function restoreWhenLabel(iso, { now = () => Date.now() } = {}) {
  if (typeof iso !== 'string' || !iso) return '';
  const date = new Date(iso);
  // Number.isNaN, not the global isNaN: a genuinely invalid Date's getTime()
  // is NaN, and Number.isNaN doesn't coerce first the way the global one
  // does -- same guard saveLabel already relies on above.
  if (Number.isNaN(date.getTime())) return '';
  const seconds = Math.max(0, Math.floor((now() - date.getTime()) / 1000));
  if (seconds < 10) return 'just now';
  if (seconds < 60) return `${seconds}s ago`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < RESTORE_ABSOLUTE_AFTER_HOURS) return `${hours}h ago`;
  // toLocaleDateString with no timezone option reads the runtime's own local
  // clock (the same "local by definition" property the module doc for this
  // file's date rules elsewhere in this codebase relies on) -- deliberately
  // no time-of-day component, since once a saved version is a day old or
  // more, which day it was matters far more than which second.
  return date.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
}

// `steps` is router.steps (every route, including the utility/guide ones);
// 'guide' is the one non-utility route excluded from the primary workflow
// (see engine/workflowProgress.js's PRIMARY_WORKFLOW/OPTIONAL_WORKFLOW
// split). A route inside that primary set gets its ordinal position; any
// other route (Settings, Feedback, Guide) names itself via its own `title`
// instead of every one of them claiming to be "Guide (optional)".
export function footerPositionLabel(steps, activeId) {
  const safeSteps = Array.isArray(steps) ? steps : [];
  const primary = safeSteps.filter((step) => step && step.id !== 'guide' && !step.utility);
  const index = primary.findIndex((step) => step.id === activeId);
  if (index !== -1) return `Step ${index + 1} of ${primary.length}`;
  const active = safeSteps.find((step) => step && step.id === activeId);
  return (active && typeof active.title === 'string' && active.title) || 'Guide (optional)';
}

// Research brief (`describe`) writes a study-wide narrative whose
// suggestions merely TARGET the active measurement, so it earns its own
// non-editing-of-that-measurement phrasing; Review (`overview`) is read-only
// and must never claim to be "editing" anything. Every other route
// (including `measurement`, which really is being edited) keeps the original
// "Now editing" phrasing. Always resolves to a complete phrase -- never a
// bare "Now editing: " -- because both branches that need a measurement name
// fall back to a literal default instead of an empty label.
export function compassScopeLine(routeId, measurementLabel) {
  const label = typeof measurementLabel === 'string' && measurementLabel.trim() ? measurementLabel.trim() : 'Not selected';
  if (routeId === 'describe') return `Suggestions target: ${label}`;
  if (routeId === 'measurement') return `Now editing: Measurement: ${label}`;
  if (routeId === 'overview') return 'Reviewing: Whole study';
  return 'Now editing: Whole study';
}

export function renderShell(root, store, router, options = {}) {
  const {
    onReset, onNewBlank, onAdoptExample, onExportProject, onImportProject,
    onRestoreRecovery, onDeleteRecovery, kbIssueCount,
    // Injected (defaulting to the real IS_SANDBOX) so both the practice-tab
    // and real-tab branches of the banner below are exercisable against the
    // DOM stub without a real `location.search` to resolve against.
    isSandbox = IS_SANDBOX,
  } = options;
  // Missing lifecycle state must degrade conservatively. Only main can know
  // that a recovery slot was actually loaded or a save completed.
  let saveState = options.saveState || { status: 'unsaved' };
  let recoveryEntries = Array.isArray(options.recoveryEntries) ? options.recoveryEntries : [];
  let workflowProgress = options.workflowProgress || { primary: [], assays: [], summary: {} };
  let themeNavButton = null;
  let featureWalkthroughHandler = null;
  root.textContent = '';

  // Persistent, non-dismissable strip: the practice tab (?demo=1) must never
  // be mistaken for the real one, so unlike every other notice in this file
  // there is no close/dismiss control here at all. Built only when isSandbox
  // is true, so the real tab's DOM carries no trace of it -- not just
  // hidden, absent. Sits above the (sticky) header rather than joining its
  // sticky stack: the ResizeObserver-published --shell-*-height custom
  // properties a few hundred lines down assume exactly header + workflow
  // strip + switcher, and this banner is practice-tab-only chrome that has
  // no reason to earn a place in that shared calculation.
  let sandboxBanner = null;
  if (isSandbox) {
    sandboxBanner = document.createElement('div');
    sandboxBanner.className = 'sandbox-banner';
    sandboxBanner.setAttribute('role', 'note');
    const bannerText = document.createElement('span');
    bannerText.className = 'sandbox-banner-text';
    bannerText.textContent = 'Practice tab — example data, saved separately from your own study. Nothing you do here changes your work.';
    sandboxBanner.appendChild(bannerText);

    const bannerActions = document.createElement('div');
    bannerActions.className = 'sandbox-banner-actions';

    const whyButton = document.createElement('button');
    whyButton.type = 'button';
    whyButton.className = 'sandbox-banner-action';
    whyButton.textContent = 'Why a separate tab?';
    whyButton.addEventListener('click', () => {
      // The real explanation, not a euphemism: this app holds exactly one
      // study at a time, and a browser tab can only hold one page's worth of
      // that state too -- so a second tab against its own storage is the
      // only way to let you take the example apart with no risk to the
      // study open in the other tab. No custom modal system exists in this
      // file (see feedbackHandoff.js for the one place that owns one, which
      // this is not part of), so this reuses the same window.alert this
      // codebase already relies on elsewhere (ui/steps/naming.js) for a
      // single-acknowledgement message.
      window.alert(
        'Micronaut keeps one study open at a time, and a browser tab can only hold one study\'s worth of that on screen -- so the only way to let you take the example apart with no risk is to give it its own tab.\n\n' +
        'Close this tab whenever you are done: your study in the other tab is still open exactly as you left it. Anything you change here, in this practice tab, is kept too, so you can come back to it.'
      );
    });
    bannerActions.appendChild(whyButton);

    if (onReset) {
      const resetButton = document.createElement('button');
      resetButton.type = 'button';
      resetButton.className = 'sandbox-banner-action';
      resetButton.textContent = 'Reset to the example';
      resetButton.addEventListener('click', () => {
        if (window.confirm('Reset this practice tab back to the shipped example? Your current practice activity will be preserved in Restore.')) {
          onReset();
        }
      });
      bannerActions.appendChild(resetButton);
    }
    sandboxBanner.appendChild(bannerActions);
  }

  const header = document.createElement('header');
  header.className = 'shell-header';
  const brand = document.createElement('button');
  brand.type = 'button';
  brand.className = 'shell-brand';
  brand.title = 'Go to Home';
  brand.setAttribute('aria-label', 'Go to Home');
  brand.addEventListener('click', () => router.navigate('home'));
  brand.appendChild(createIcon('microscope', 'brand-mark'));
  const brandCopy = document.createElement('div');
  const title = document.createElement('div');
  title.className = 'shell-title';
  title.textContent = 'Micronaut Planner';
  const subtitle = document.createElement('div');
  subtitle.className = 'shell-subtitle';
  subtitle.textContent = 'Experiment design workspace';
  brandCopy.append(title, subtitle);
  brand.appendChild(brandCopy);

  const headerActions = document.createElement('div');
  headerActions.className = 'header-actions';
  const saveIndicator = document.createElement('div');
  saveIndicator.className = 'shell-save-indicator';
  saveIndicator.setAttribute('role', 'status');
  saveIndicator.setAttribute('aria-live', 'polite');
  function renderSaveState() {
    saveIndicator.classList.toggle('is-failed', saveState?.status === 'failed');
    saveIndicator.classList.toggle('is-saving', saveState?.status === 'saving');
    saveIndicator.classList.toggle('is-unsaved', saveState?.status === 'unsaved');
    saveIndicator.textContent = saveLabel(saveState);
  }
  renderSaveState();
  headerActions.appendChild(saveIndicator);
  // New study and Walkthrough live in the nav rail's control panel
  // (navUtilities, alongside Settings/Feedback) rather than the header --
  // they are appended there in renderNav so they survive its re-render.
  let newStudy = null;
  if (onNewBlank) {
    newStudy = document.createElement('button');
    newStudy.type = 'button';
    newStudy.className = 'nav-step nav-action nav-new-study';
    newStudy.appendChild(createIcon('add', 'nav-step-icon'));
    const newStudyLabel = document.createElement('span');
    newStudyLabel.className = 'nav-step-label';
    newStudyLabel.textContent = 'New study';
    newStudy.appendChild(newStudyLabel);
    newStudy.title = 'Start a blank study. Previous versions remain available in Restore.';
    newStudy.addEventListener('click', () => {
      if (window.confirm('Start a blank study? Your current work is kept as a protected snapshot in Restore (Restore keeps five versions; the most recent snapshots are protected first).')) onNewBlank();
    });
  }

  const featureWalkthrough = document.createElement('button');
  featureWalkthrough.type = 'button';
  featureWalkthrough.className = 'nav-step nav-action nav-walkthrough';
  featureWalkthrough.appendChild(createIcon('walkthrough', 'nav-step-icon'));
  const featureWalkthroughLabel = document.createElement('span');
  featureWalkthroughLabel.className = 'nav-step-label';
  featureWalkthroughLabel.textContent = 'Walkthrough';
  featureWalkthrough.appendChild(featureWalkthroughLabel);
  featureWalkthrough.title = 'Take a focused tour of the app’s feature areas.';
  featureWalkthrough.setAttribute('aria-label', 'Start feature walkthrough');
  featureWalkthrough.disabled = true;
  featureWalkthrough.addEventListener('click', () => featureWalkthroughHandler?.(featureWalkthrough));

  const utilities = document.createElement('div');
  utilities.className = 'shell-utilities';
  const utilityToggle = document.createElement('button');
  utilityToggle.type = 'button';
  utilityToggle.className = 'shell-utility-toggle';
  utilityToggle.textContent = 'Utilities';
  utilityToggle.setAttribute('aria-haspopup', 'menu');
  utilityToggle.setAttribute('aria-expanded', 'false');
  const utilityMenu = document.createElement('div');
  utilityMenu.className = 'shell-utility-menu';
  utilityMenu.setAttribute('role', 'menu');
  utilityMenu.hidden = true;
  function closeMenu(focus = false) {
    utilityMenu.hidden = true;
    utilityToggle.setAttribute('aria-expanded', 'false');
    if (focus) utilityToggle.focus();
  }
  function action(label, callback, className = '', role = 'menuitem') {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = `shell-utility-action ${className}`.trim();
    button.setAttribute('role', role);
    button.textContent = label;
    button.addEventListener('click', () => {
      // closeMenu() hides utilityMenu, and this button is IN utilityMenu --
      // once hidden it is no longer focusable at all, so a later
      // previouslyFocused.focus() on it would silently no-op (same failure
      // mode as D2-P1, one level up: the "opener" a callback restores focus
      // to must stay focusable after this click handler returns). utilityToggle
      // is the one control here guaranteed to still be visible and focusable,
      // and is already where Escape-driven closeMenu(true) sends focus, so a
      // callback that itself opens a further modal (the feedback handoff
      // modal) gets it as the opener to restore to on close.
      closeMenu();
      callback(utilityToggle);
    });
    return button;
  }
  utilityToggle.addEventListener('click', () => {
    utilityMenu.hidden = !utilityMenu.hidden;
    utilityToggle.setAttribute('aria-expanded', String(!utilityMenu.hidden));
  });
  utilityToggle.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !utilityMenu.hidden) {
      event.preventDefault();
      closeMenu(true);
    }
  });
  utilityMenu.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') { event.preventDefault(); closeMenu(true); }
  });
  document.addEventListener('pointerdown', (event) => { if (!utilities.contains(event.target)) closeMenu(); });

  // This used to read "Reset to example study" and REPLACE the study on
  // screen after a window.confirm -- onReset (core/appController.js's
  // openExampleStudy) now refuses to run at all outside the practice tab, so
  // that control would be a dead button here even with the confirm kept.
  // Opening the practice tab (its own storage, ?demo=1) is the real
  // replacement, and it displaces nothing on screen, so there is nothing
  // left to confirm.
  // Hidden inside the practice tab itself, where it would offer to open the
  // tab you are already standing in. The banner's "Reset to the example"
  // above is the equivalent control there.
  if (!isSandbox) {
    utilityMenu.appendChild(action('Open example in a practice tab', () => {
      openInNewTab(SANDBOX_URL);
    }));
  }
  if (onExportProject) utilityMenu.appendChild(action('Export project backup', onExportProject));
  if (onImportProject) {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.json,application/json';
    input.className = 'shell-project-import-input';
    input.hidden = true;
    input.addEventListener('change', async () => {
      const file = input.files?.[0];
      input.value = '';
      if (!file) return;
      try {
        await onImportProject(file);
      } catch (err) {
        // The import itself reports its own failures; a throw here means the
        // shell failed AFTER a successful import. Say so instead of dropping
        // the rejection silently (red-team D1).
        console.error('Import completed but the page failed to refresh:', err);
        showToast('The project was imported, but the page could not refresh -- reload to see it.');
      }
    });
    utilityMenu.append(action('Import project backup', () => input.click()), input);
  }
  const restoreGroup = document.createElement('div');
  restoreGroup.className = 'shell-restore-group';
  const restoreTitle = document.createElement('div');
  restoreTitle.className = 'shell-utility-heading';
  restoreTitle.textContent = 'Restore previous version';
  const restoreList = document.createElement('div');
  restoreList.className = 'shell-restore-list';
  restoreGroup.append(restoreTitle, restoreList);
  utilityMenu.appendChild(restoreGroup);
  function renderRecoveryEntries() {
    restoreList.textContent = '';
    if (!onRestoreRecovery || recoveryEntries.length === 0) {
      const none = document.createElement('p');
      none.className = 'shell-restore-empty';
      none.textContent = 'No saved versions yet.';
      restoreList.appendChild(none);
      return;
    }
    const total = recoveryEntries.length;
    recoveryEntries.forEach((entry, index) => {
      const entryTitle = entry.title || 'Untitled study';
      // V5-NEW-03: distinct rows can share both title ('Untitled study') and
      // even the same rendered relative time, making them indistinguishable
      // to a screen-reader user in particular. Position among the ring's own
      // entries (`version i of n`) is always unique even when title and time
      // are not, so it goes into the accessible name below regardless of
      // whether a when-label exists.
      const version = index + 1;
      const row = document.createElement('div');
      row.className = 'shell-restore-row';
      const titleLine = `${index === 0 ? 'Latest: ' : ''}${entryTitle}`;
      const restore = action(titleLine, () => {
        if (window.confirm('Restore this saved version? Your current work is kept as a protected snapshot in Restore (Restore keeps five versions; the most recent snapshots are protected first).')) {
          onRestoreRecovery(entry.id);
        }
      }, 'shell-restore-action');
      restore.title = 'Restore this saved version';
      // action() just set restore.textContent above, which (per its own doc
      // comment) is a SINGLE text node -- action() is shared with four other
      // menu items and isn't touched for this. appendChild here adds the
      // timestamp as a SECOND node alongside it instead, which is exactly
      // what lets app.css's .shell-restore-when put it on its own line below
      // titleLine without any change to that shared helper.
      // recoveryEntries() (appController.js) returns savedAt: null for any
      // slot saved before that field existed, so '' here is not an edge case
      // -- it is what every upgrading user's oldest slots look like on first
      // load, and skipping the span entirely reproduces today's one-line row
      // exactly for them.
      const whenLabel = restoreWhenLabel(entry.savedAt);
      if (whenLabel) {
        const when = document.createElement('span');
        when.className = 'shell-restore-when';
        when.textContent = whenLabel;
        // Screen readers compute a button's accessible name from its text
        // content unless an aria-label overrides that -- and with two text
        // nodes now inside `restore` (titleLine, then whenLabel with no
        // separator between them), that computed name would run the two
        // together verbatim, e.g. "Latest: Autophagy assay5m ago". aria-hidden
        // here takes the second line out of that computation, and the
        // explicit aria-label below puts the same two facts back in as one
        // properly punctuated phrase instead -- so sighted and screen-reader
        // users get the same information, just assembled differently.
        when.setAttribute('aria-hidden', 'true');
        restore.appendChild(when);
      }
      restore.setAttribute('aria-label', `${entryTitle}, version ${version} of ${total}, saved ${whenLabel || 'an unknown time'}`);
      row.appendChild(restore);
      if (onDeleteRecovery) {
        const remove = document.createElement('button');
        remove.type = 'button';
        remove.className = 'shell-restore-delete';
        remove.setAttribute('role', 'menuitem');
        remove.setAttribute('aria-label', `Permanently delete the saved version "${entryTitle}", version ${version} of ${total}`);
        remove.title = 'Permanently delete this saved version';
        remove.appendChild(createIcon('close', 'button-icon'));
        remove.addEventListener('click', (event) => {
          event.stopPropagation();
          if (window.confirm(`Permanently delete the saved version "${entryTitle}"? This cannot be undone.`)) {
            closeMenu();
            onDeleteRecovery(entry.id);
          }
        });
        row.appendChild(remove);
      }
      restoreList.appendChild(row);
    });
  }
  renderRecoveryEntries();
  utilityMenu.appendChild(action('Copy feedback report', (opener) => {
    const report = buildFeedbackReport({ currentStepId: router.current(), kbIssueCount, userAgent: typeof navigator !== 'undefined' ? navigator.userAgent : undefined, experiment: store.get() });
    handoffFeedback({ report, channel: 'copy', opener });
  }));
  utilityMenu.appendChild(action('Open GitHub issue', (opener) => {
    const report = buildFeedbackReport({ currentStepId: router.current(), kbIssueCount, userAgent: typeof navigator !== 'undefined' ? navigator.userAgent : undefined, experiment: store.get() });
    handoffFeedback({ report, channel: 'github', opener });
  }));
  // A persisted theme is an explicit preference. With System selected, do
  // not set a data-theme attribute so the stylesheet's media query can track
  // the operating system as it changes.
  const storedTheme = readPreference(THEME_KEY);
  let theme = ['dark', 'light', 'system'].includes(storedTheme) ? storedTheme : 'system';
  const themeGroup = document.createElement('div');
  themeGroup.className = 'shell-theme-group';
  const themeTitle = document.createElement('div');
  themeTitle.className = 'shell-utility-heading';
  themeTitle.textContent = 'Color mode';
  themeGroup.appendChild(themeTitle);
  const themeActions = new Map();
  function applyTheme() {
    if (theme === 'system') document.documentElement.removeAttribute('data-theme');
    else document.documentElement.setAttribute('data-theme', theme);
    const saved = savePreference(THEME_KEY, theme);
    themeActions.forEach((button, mode) => {
      const selected = mode === theme;
      button.setAttribute('aria-checked', String(selected));
      button.classList.toggle('is-selected', selected);
    });
    if (themeNavButton) {
      // This is an action, not a readout: it names the appearance a click
      // will apply. System follows the current OS appearance until a user
      // makes that first explicit light/dark choice.
      const effectiveTheme = theme === 'system'
        ? (window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')
        : theme;
      const nextTheme = effectiveTheme === 'dark' ? 'light' : 'dark';
      const label = `${nextTheme[0].toUpperCase()}${nextTheme.slice(1)}`;
      const bulbState = nextTheme === 'light' ? 'on' : 'off';
      const bulb = createIcon(bulbState === 'on' ? 'lightbulb-on' : 'lightbulb', 'nav-theme-icon');
      const copy = document.createElement('span');
      copy.className = 'nav-theme-label';
      copy.textContent = `Theme · ${label}`;
      themeNavButton.replaceChildren(bulb, copy);
      themeNavButton.dataset.themeMode = nextTheme;
      themeNavButton.dataset.bulbState = bulbState;
      themeNavButton.setAttribute('aria-label', `Switch to ${label} theme.`);
      themeNavButton.title = `Light bulb ${bulbState}. Switch to ${label} theme.`;
    }
    return saved;
  }
  ['dark', 'light', 'system'].forEach((mode) => {
    const label = mode === 'system' ? 'System' : `${mode[0].toUpperCase()}${mode.slice(1)} mode`;
    const modeAction = action(label, () => {
      theme = mode;
      if (!applyTheme()) showToast('Could not save that preference — it will reset when you reload.');
    }, 'shell-theme-action', 'menuitemradio');
    modeAction.setAttribute('aria-checked', 'false');
    themeActions.set(mode, modeAction);
    themeGroup.appendChild(modeAction);
  });
  applyTheme();
  utilityMenu.appendChild(themeGroup);
  utilities.append(utilityToggle, utilityMenu);
  headerActions.appendChild(utilities);
  header.append(brand, headerActions);

  const workflowStrip = document.createElement('section');
  workflowStrip.className = 'workflow-strip experiment-compass';
  workflowStrip.setAttribute('aria-label', 'Study map compass');
  const workflowSummary = document.createElement('span');
  // Keep the compass title independent of the legacy workflow-summary rule,
  // which deliberately disappears at tablet widths. ORI-17 will own the
  // settled visual treatment for this new compass selector.
  workflowSummary.className = 'experiment-compass-title';
  const compassDetails = document.createElement('div');
  compassDetails.className = 'experiment-compass-details';
  const compassScope = document.createElement('span');
  compassScope.className = 'experiment-compass-scope';
  const compassNext = document.createElement('div');
  compassNext.className = 'experiment-compass-next';
  workflowStrip.append(workflowSummary, compassDetails, compassScope, compassNext);

  const switcher = document.createElement('div');
  switcher.className = 'assay-switcher-bar';
  switcher.setAttribute('role', 'tablist');
  switcher.setAttribute('aria-label', 'Measurements');
  const switcherLabel = document.createElement('span');
  switcherLabel.className = 'assay-switcher-label';
  switcherLabel.textContent = 'Active measurement';

  function primarySteps() {
    return (Array.isArray(workflowProgress.primary) ? workflowProgress.primary : []).map((step) => ({ ...step, routeId: routeForWorkflow(step.id) }));
  }
  function workflowStep(routeId) {
    return primarySteps().find((step) => step.id === workflowForRoute(routeId));
  }
  // workflowProgress's default at options.workflowProgress (:52) carries no
  // assays/statuses at all, so a lookup miss falls back to
  // measurementStatus(null)'s all-lowest record rather than leaving the pill
  // undefined on first paint.
  function measurementStatusFor(id) {
    const entry = Array.isArray(workflowProgress.assays)
      ? workflowProgress.assays.find((assay) => assay?.id === id)
      : null;
    return entry?.status || measurementStatus(null);
  }
  function compassText(value, fallback) {
    return typeof value === 'string' && value.trim() ? value.trim() : fallback;
  }
  function compassDisplayText(value, limit = 96) {
    return value.length > limit ? `${value.slice(0, Math.max(1, limit - 1)).trimEnd()}…` : value;
  }
  function comparisonSummary(map) {
    const comparison = map && typeof map.comparison === 'object' ? map.comparison : {};
    const groups = Array.isArray(comparison.groups)
      ? comparison.groups.filter((group) => typeof group === 'string' && group.trim()).map((group) => group.trim())
      : [];
    if (comparison.mode === 'observational') return COMPARISON_MODE_LABELS.observational;
    if (comparison.mode === 'groups' && groups.length > 0) return groups.join(' vs ');
    return '';
  }
  // Research brief accepts measurement-scoped SUGGESTIONS while writing a
  // study-wide narrative, and the measurement page is entirely one
  // measurement; everything else (including the read-only Review) has no
  // single measurement in scope. Only those two routes need the active
  // measurement's own label.
  function compassMeasurementLabel(experiment, map) {
    const measurements = Array.isArray(map?.measurements) ? map.measurements : [];
    const active = measurements.find((measurement) => measurement?.id === experiment.activeAssayId);
    return compassText(active?.label, 'Not selected');
  }
  function nextDecisionDestination(nextDecision, experiment) {
    if (!nextDecision || typeof nextDecision !== 'object' || typeof nextDecision.routeId !== 'string') return null;
    // Samples & design, Acquisition and Data plan are sections of the
    // measurement page now (core/router.js's ROUTE_ALIASES), so a decision
    // that names one of them leads there.
    const workflowRouteId = routeForWorkflow(nextDecision.routeId);
    const routeId = ['design', 'panel', 'naming'].includes(workflowRouteId) ? 'measurement' : workflowRouteId;
    if (!router.steps.some((step) => step.id === routeId)) return null;
    const measurementId = typeof nextDecision.measurementId === 'string' ? nextDecision.measurementId : '';
    if (measurementId && !(Array.isArray(experiment.assays) && experiment.assays.some((assay) => assay?.id === measurementId))) return null;
    return { routeId, measurementId };
  }
  function renderCompass(activeId = router.current()) {
    const experiment = store.get();
    const map = workflowProgress.map && typeof workflowProgress.map === 'object' ? workflowProgress.map : {};
    const measurements = Array.isArray(map.measurements) ? map.measurements : [];
    const titleText = compassText(experiment.meta?.title, compassText(map.question?.value, 'Untitled study'));
    const questionText = compassText(map.question?.value, '');
    const systemText = compassText(map.system?.value, '');
    const scopeLine = compassScopeLine(activeId, compassMeasurementLabel(experiment, map));

    workflowSummary.textContent = compassDisplayText(titleText);
    workflowSummary.title = titleText;
    workflowSummary.setAttribute('aria-label', titleText);
    compassScope.textContent = compassDisplayText(scopeLine);
    compassScope.title = scopeLine;
    compassScope.setAttribute('aria-label', scopeLine);

    compassDetails.textContent = '';
    const comparisonText = comparisonSummary(map);
    [
      questionText && `Question: ${questionText}`,
      systemText && `System: ${systemText}`,
      comparisonText && `Comparison: ${comparisonText}`,
      measurements.length !== 1 && `${measurements.length} measurement${measurements.length === 1 ? '' : 's'}`,
    ].filter(Boolean).forEach((text) => {
      const detail = document.createElement('span');
      detail.className = 'experiment-compass-detail';
      detail.textContent = compassDisplayText(text);
      detail.title = text;
      detail.setAttribute('aria-label', text);
      compassDetails.appendChild(detail);
    });
    if (experiment.meta?.origin === 'example') {
      const ownership = document.createElement('span');
      ownership.className = 'experiment-compass-example';
      ownership.textContent = 'Example — changes are not your study';
      compassDetails.appendChild(ownership);
    }

    compassNext.textContent = '';
    const nextDecision = map.nextDecision && typeof map.nextDecision === 'object' ? map.nextDecision : null;
    if (!nextDecision) {
      compassNext.textContent = 'No outstanding map decision.';
      return;
    }
    const nextLabel = `Next decision: ${compassText(nextDecisionLabel(map, nextDecision), 'Review the study map')}`;
    const destination = nextDecisionDestination(nextDecision, experiment);
    if (!destination) {
      // A stale map must remain inert: never navigate, and especially never
      // select a deleted measurement from an old decision payload.
      compassNext.textContent = nextLabel;
      return;
    }
    const nextButton = document.createElement('button');
    nextButton.type = 'button';
    nextButton.className = 'experiment-compass-next-action';
    nextButton.textContent = nextLabel;
    nextButton.addEventListener('click', () => {
      const current = store.get();
      const currentDestination = nextDecisionDestination(nextDecision, current);
      if (!currentDestination) {
        showToast('That measurement is no longer available.');
        return;
      }
      // Validate against fresh state and select by stable id before the route
      // renders; no decision/context logic is recreated in the shell.
      if (currentDestination.measurementId && current.activeAssayId !== currentDestination.measurementId) {
        store.patch({ activeAssayId: currentDestination.measurementId });
      }
      router.navigate(currentDestination.routeId);
    });
    compassNext.appendChild(nextButton);
  }
  function renderSwitcher(experiment) {
    switcher.replaceChildren(switcherLabel);
    const assays = Array.isArray(experiment.assays) ? experiment.assays : [];
    assays.forEach((assay, index) => {
      const pill = document.createElement('div');
      const active = assay.id === experiment.activeAssayId;
      pill.className = `assay-pill${active ? ' active' : ''}`;
      const select = document.createElement('button');
      select.type = 'button';
      select.className = 'assay-pill-label';
      select.setAttribute('role', 'tab');
      select.setAttribute('aria-selected', String(active));
      select.textContent = assay.label || `Measurement ${index + 1}`;
      select.addEventListener('click', () => { if (assay.id !== store.get().activeAssayId) store.patch({ activeAssayId: assay.id }); });
      const badge = document.createElement('span');
      const status = measurementStatusFor(assay.id);
      const toneClass = MEASUREMENT_TONE_CLASS[status.tone] || MEASUREMENT_TONE_CLASS.neutral;
      badge.className = `assay-progress-badge ${toneClass}`;
      badge.textContent = measurementStatusLabel(status.headline.scope, status.headline.status);
      const scopedStatusLabel = measurementStatusScopedLabel(status.headline.scope, status.headline.status);
      badge.title = scopedStatusLabel;
      badge.setAttribute('aria-label', scopedStatusLabel);
      pill.append(select, badge);
      if (assays.length > 1) {
        const remove = document.createElement('button');
        remove.type = 'button';
        remove.className = 'assay-pill-delete';
        remove.appendChild(createIcon('close', 'button-icon'));
        remove.setAttribute('aria-label', `Delete measurement ${assay.label || `Measurement ${index + 1}`}`);
        remove.addEventListener('click', (event) => {
          event.stopPropagation();
          const deletedLabel = assay.label || `Measurement ${index + 1}`;
          // R4-16: the old text ('Delete measurement "X"?') promised nothing
          // either way about recoverability, which read as a flat, unqualified
          // "This cannot be undone." once a caller added that phrase elsewhere
          // for the same action -- while every earlier autosave of this study
          // (including this measurement) still survives in Restore for as
          // long as persist.js's ring keeps that slot. Naming that honestly
          // matches the same "kept in Restore" wording the other lifecycle
          // confirms in this file use.
          if (!window.confirm(`Delete measurement "${deletedLabel}" and all its design, panel, and naming data? An earlier saved version of this study, including this measurement, may still be available in Restore.`)) return;
          const next = removeAssay(store.get(), assay.id);
          if (next) {
            store.patch(next);
            showToast(`Deleted "${deletedLabel}" and its design, panel, and naming data.`);
          }
        });
        pill.appendChild(remove);
      }
      switcher.appendChild(pill);
    });
    const add = document.createElement('button');
    add.type = 'button';
    add.className = 'assay-pill-add';
    add.textContent = '+ Add measurement';
    add.setAttribute('aria-label', 'Add measurement');
    add.disabled = assays.length >= MAX_STUDY_ROWS;
    add.addEventListener('click', () => {
      const current = store.get();
      const id = shortId();
      const { assay, provenanceSlotKey, provenanceEntry } = seedAssayGroups(groupSeedLevels(current), id);
      store.patch((state) => ({ assays: [...state.assays, assay], activeAssayId: id, provenance: { ...state.provenance, slots: { ...state.provenance.slots, [provenanceSlotKey]: provenanceEntry } } }));
    });
    switcher.appendChild(add);
  }

  const body = document.createElement('div');
  body.className = 'shell-body';
  let navCollapsed = readPreference(NAV_COLLAPSED_KEY) === '1';
  if (navCollapsed) body.classList.add('shell-nav-collapsed');
  const nav = document.createElement('nav');
  nav.className = 'shell-nav';
  nav.setAttribute('aria-label', 'Steps');
  const sticky = document.createElement('div');
  sticky.className = 'nav-sticky';
  const navToggle = document.createElement('button');
  navToggle.type = 'button';
  navToggle.className = 'nav-toggle';
  function renderNavToggle() {
    navToggle.textContent = navCollapsed ? '»' : '«';
    navToggle.setAttribute('aria-label', navCollapsed ? 'Expand step navigation' : 'Collapse step navigation');
    navToggle.setAttribute('aria-expanded', String(!navCollapsed));
  }
  navToggle.addEventListener('click', () => {
    navCollapsed = !navCollapsed;
    const saved = savePreference(NAV_COLLAPSED_KEY, navCollapsed ? '1' : '0');
    body.classList.toggle('shell-nav-collapsed', navCollapsed);
    renderNavToggle();
    if (!saved) showToast('Could not save that preference — it will reset when you reload.');
  });
  renderNavToggle();
  const navSteps = document.createElement('div');
  navSteps.className = 'nav-steps';
  const navUtilities = document.createElement('div');
  navUtilities.className = 'nav-utilities';
  themeNavButton = document.createElement('button');
  themeNavButton.type = 'button';
  themeNavButton.className = 'nav-theme-toggle';
  themeNavButton.addEventListener('click', () => {
    const effectiveTheme = theme === 'system'
      ? (window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')
      : theme;
    theme = effectiveTheme === 'dark' ? 'light' : 'dark';
    if (!applyTheme()) showToast('Could not save that preference — it will reset when you reload.');
  });
  applyTheme();
  sticky.append(navToggle, navSteps, navUtilities);
  nav.appendChild(sticky);
  const main = document.createElement('main');
  main.className = 'shell-main';
  // Target of the "Skip to content" link in index.html (R5-12). A <main>
  // is not focusable on its own, so tabindex=-1 lets the link's fragment
  // jump / focus() land here instead of silently falling back to <body>;
  // -1 keeps it out of the normal Tab order.
  main.id = 'main-content';
  main.tabIndex = -1;
  // One stable, non-modal host for both guided progress and explanation-only
  // content. Main/controller code owns what appears here; the shell only owns
  // its semantic placement and visibility.
  const guidedAsideHost = document.createElement('aside');
  guidedAsideHost.id = 'guided-context-panel';
  guidedAsideHost.className = 'guided-aside-host';
  guidedAsideHost.setAttribute('aria-label', 'Contextual workflow explanation');
  guidedAsideHost.hidden = true;
  body.append(nav, main, guidedAsideHost);

  const footer = document.createElement('footer');
  footer.className = 'workflow-footer';
  footer.setAttribute('aria-label', 'Workflow navigation');
  const back = document.createElement('button');
  back.type = 'button'; back.className = 'workflow-back'; back.textContent = 'Back';
  const position = document.createElement('span'); position.className = 'workflow-position';
  const explain = document.createElement('button');
  explain.type = 'button';
  explain.className = 'workflow-explain';
  explain.textContent = 'Explain this step';
  explain.setAttribute('aria-controls', guidedAsideHost.id);
  const next = document.createElement('button');
  next.type = 'button'; next.className = 'workflow-continue'; next.textContent = 'Continue';
  footer.append(back, position, explain, next);
  const status = document.createElement('div');
  status.className = 'shell-status';
  status.setAttribute('role', 'status');
  status.setAttribute('aria-live', 'polite');
  root.append(...(sandboxBanner ? [sandboxBanner] : []), header, workflowStrip, switcher, body, footer, status);

  // Publishes the footer's real, current height so .shell-status and
  // .shell-main (app.css) can clear it exactly instead of duplicating a
  // guessed magic number in three places. A hidden/zero-height footer
  // naturally publishes 0px, which is the correct clearance for that case.
  // Guarded for environments without ResizeObserver (e.g. the Node test
  // runner that imports this module without a browser) -- the CSS fallback
  // value covers those.
  if (typeof ResizeObserver === 'function') {
    const publishFooterHeight = () => {
      document.documentElement.style.setProperty(
        '--workflow-footer-height',
        `${Math.ceil(footer.getBoundingClientRect().height)}px`
      );
    };
    new ResizeObserver(publishFooterHeight).observe(footer);
    publishFooterHeight();
  }

  // Publishes the header, study compass and measurement switcher's own
  // heights (each becomes sticky in app.css, stacked in this order) plus
  // their combined total, so .nav-sticky can size itself to exactly the
  // remaining viewport instead of assuming a fixed 210px and either
  // overshooting (control panel dangles past the fold) or undershooting
  // (rail clipped). Individual heights -- not just the total -- are needed
  // because each bar's own `top` offset in a sticky stack is the sum of the
  // bars above it, and any bar's rendered height can change independently
  // (a long brand/study title wraps, a badge appears). Any bar reporting 0
  // (e.g. hidden by a future change) is naturally the correct contribution.
  // Same guard/pattern as publishFooterHeight above.
  if (typeof ResizeObserver === 'function') {
    const chromeBars = [
      ['--shell-header-height', header],
      ['--shell-workflow-strip-height', workflowStrip],
      ['--shell-switcher-height', switcher],
    ];
    const publishChromeHeight = () => {
      let total = 0;
      chromeBars.forEach(([varName, el]) => {
        const h = el.getBoundingClientRect().height;
        total += h;
        document.documentElement.style.setProperty(varName, `${Math.ceil(h)}px`);
      });
      document.documentElement.style.setProperty('--shell-chrome-height', `${Math.ceil(total)}px`);
    };
    const chromeObserver = new ResizeObserver(publishChromeHeight);
    chromeBars.forEach(([, el]) => chromeObserver.observe(el));
    publishChromeHeight();
  }

  function renderWorkflowStrip() {
    renderCompass();
  }
  // Falls back to the generic word when nothing is selected yet, so the nav
  // never renders an empty item.
  function activeMeasurementNavLabel() {
    const experiment = store.get();
    const assays = Array.isArray(experiment.assays) ? experiment.assays : [];
    const index = assays.findIndex((assay) => assay && assay.id === experiment.activeAssayId);
    if (index === -1) return 'Measurement';
    const label = assays[index] && typeof assays[index].label === 'string' ? assays[index].label.trim() : '';
    return label || `Measurement ${index + 1}`;
  }

  function renderNav(activeId) {
    navSteps.textContent = '';
    navUtilities.textContent = '';
    const utilityButtons = new Map();
    router.steps.forEach((step) => {
      const current = workflowStep(step.id);
      // The per-measurement entry ("Measurement") names the ACTIVE
      // measurement, so unlike every other nav step it must show THAT
      // measurement's own badge -- the same headline the registry row and
      // the switcher pill read off workflowProgress.assays[i].status -- not
      // the 'measurement' primary step's aggregate across every assay
      // (design/microscopy/naming, OR'd over all measurements). Reading the
      // same status record here is what R4-08 asked for: one vocabulary, not
      // a fourth mapping. See docs/plans/status-scopes.md.
      const isMeasurementStep = step.id === 'measurement';
      const activeStatus = isMeasurementStep ? measurementStatusFor(store.get().activeAssayId) : null;
      const badge = activeStatus
        ? {
            state: (MEASUREMENT_TONE_CLASS[activeStatus.tone] || MEASUREMENT_TONE_CLASS.neutral).replace(/^is-/, ''),
            text: measurementStatusLabel(activeStatus.headline.scope, activeStatus.headline.status),
            scoped: measurementStatusScopedLabel(activeStatus.headline.scope, activeStatus.headline.status),
          }
        : current
          ? { state: current.state, text: stateLabel(current.state) }
          : null;
      const button = document.createElement('button');
      button.type = 'button';
      button.className = `nav-step${step.id === activeId ? ' active' : ''}${badge ? ` workflow-state-${badge.state}` : ''}`;
      button.dataset.stepId = step.id;
      // "Measurements" (the registry) and "Measurement" (the one you opened)
      // truncate to the same thing in the collapsed rail and read as a
      // duplicate when expanded. The detail route names the measurement it is
      // actually showing instead, which is both distinguishable and more
      // useful -- it says where you are, not what kind of page this is.
      const label = isMeasurementStep ? activeMeasurementNavLabel() : (step.title || step.id);
      const accessibleLabel = badge ? `${label} — ${badge.scoped || badge.text}` : label;
      button.setAttribute('aria-label', accessibleLabel);
      // Native hover text cannot be clipped by the narrow collapsed rail.
      // Set unconditionally -- not just when `badge` (a workflow-progress
      // state) exists -- because utility steps like Settings and Feedback
      // have no workflow state at all, and the icon-only rail at <=900px
      // width is otherwise their only label. When `badge` does exist, the
      // expanded badge remains the visible status authority; the title just
      // mirrors it for the collapsed/narrow states.
      button.title = accessibleLabel;
      button.appendChild(createIcon(step.id === 'panel' ? 'microscope' : step.id, 'nav-step-icon'));
      const copy = document.createElement('span'); copy.className = 'nav-step-label'; copy.textContent = label;
      button.appendChild(copy);
      if (badge) {
        const badgeEl = document.createElement('span');
        badgeEl.className = `nav-step-badge is-${badge.state}`;
        badgeEl.textContent = badge.text;
        if (badge.scoped) {
          badgeEl.title = badge.scoped;
          badgeEl.setAttribute('aria-label', badge.scoped);
        }
        button.appendChild(badgeEl);
      }
      button.addEventListener('click', () => router.navigate(step.id));
      if (step.utility) utilityButtons.set(step.id, button); else navSteps.appendChild(button);
    });
    if (newStudy) navUtilities.appendChild(newStudy);
    navUtilities.appendChild(featureWalkthrough);
    // Settings sits above Feedback in the control panel; any other utility
    // step keeps the order router.steps already defines.
    const orderedUtilityIds = ['settings', 'feedback', ...[...utilityButtons.keys()].filter((id) => id !== 'settings' && id !== 'feedback')];
    orderedUtilityIds.forEach((id) => {
      const button = utilityButtons.get(id);
      if (button) navUtilities.appendChild(button);
    });
    const manualLink = document.createElement('a');
    manualLink.className = 'nav-step';
    manualLink.dataset.stepId = 'manual';
    manualLink.href = 'manual/index.html';
    manualLink.target = '_blank';
    manualLink.rel = 'noopener noreferrer';
    manualLink.setAttribute('aria-label', 'User manual (opens in a new tab)');
    manualLink.title = 'User manual (opens in a new tab)';
    manualLink.appendChild(createIcon('manual', 'nav-step-icon'));
    const manualLabel = document.createElement('span');
    manualLabel.className = 'nav-step-label';
    manualLabel.textContent = 'User manual';
    manualLink.appendChild(manualLabel);
    navUtilities.appendChild(manualLink);
    const releaseNotesLink = document.createElement('a');
    releaseNotesLink.className = 'nav-step';
    releaseNotesLink.dataset.stepId = 'release-notes';
    releaseNotesLink.href = 'release-notes/index.html';
    releaseNotesLink.target = '_blank';
    releaseNotesLink.rel = 'noopener noreferrer';
    releaseNotesLink.setAttribute('aria-label', 'Release notes (opens in a new tab)');
    releaseNotesLink.title = 'Release notes (opens in a new tab)';
    releaseNotesLink.appendChild(createIcon('template', 'nav-step-icon'));
    const releaseNotesLabel = document.createElement('span');
    releaseNotesLabel.className = 'nav-step-label';
    releaseNotesLabel.textContent = 'Release notes';
    releaseNotesLink.appendChild(releaseNotesLabel);
    navUtilities.appendChild(releaseNotesLink);
    navUtilities.appendChild(themeNavButton);
  }
  let explainStepHandler = null;
  function renderFooter(activeId = router.current()) {
    const steps = primarySteps();
    const index = steps.findIndex((step) => step.routeId === activeId);
    const currentStep = workflowStep(activeId);
    const mapDecision = workflowProgress.map?.nextDecision;
    const currentExperiment = store.get();
    const mapDestination = nextDecisionDestination(mapDecision, currentExperiment);
    // A map decision owned by the visible step is useful guidance, but it is
    // not a navigation destination. Treating it as one made Continue route
    // back to the same hash (notably Samples & design) and appear inert.
    // Switching to another measurement on this same route remains a real
    // destination and must keep the map-aware behavior.
    const isCurrentDestination = (destination, experiment) =>
      destination &&
      destination.routeId === activeId &&
      (!destination.measurementId || destination.measurementId === experiment.activeAssayId);
    const continueDestination = isCurrentDestination(mapDestination, currentExperiment) ? null : mapDestination;
    position.textContent = footerPositionLabel(router.steps, activeId);
    back.disabled = index <= 0;
    next.disabled = continueDestination === null && (index === -1 || index >= steps.length - 1);
    next.textContent = continueDestination ? 'Continue to next decision' : 'Continue';
    explain.disabled = !currentStep || typeof explainStepHandler !== 'function';
    back.onclick = () => { if (index > 0) router.navigate(steps[index - 1].routeId); };
    next.onclick = () => {
      if (continueDestination) {
        const current = store.get();
        const freshDestination = nextDecisionDestination(mapDecision, current);
        if (freshDestination && !isCurrentDestination(freshDestination, current)) {
          if (freshDestination.measurementId && current.activeAssayId !== freshDestination.measurementId) {
            store.patch({ activeAssayId: freshDestination.measurementId });
          }
          router.navigate(freshDestination.routeId);
          return;
        }
      }
      // The map either already points here or changed while the user was
      // deciding. In both cases Continue retains its dependable linear path.
      if (index !== -1 && index < steps.length - 1) router.navigate(steps[index + 1].routeId);
    };
    // currentStep.id is the canonical workflow id: workflowStep() applies
    // the existing panel -> microscopy alias in one shared place.
    explain.onclick = () => {
      if (currentStep && typeof explainStepHandler === 'function') explainStepHandler(currentStep.id);
    };
  }
  router.onChange((id) => { renderCompass(id); renderNav(id); renderFooter(id); });
  store.subscribe((state) => { renderCompass(router.current()); renderSwitcher(state); });
  renderSwitcher(store.get());
  renderWorkflowStrip();
  renderNav(router.current());
  renderFooter(router.current());

  // R6-06/R5-04: a toast used to be ONE mutable slot -- a second showToast()
  // call in the same synchronous tick (main.js fires the KB-issue warning and
  // the recovery notice back to back at boot) overwrote the first before a
  // single frame painted, so the earlier message was never merely
  // deprioritised, it was destroyed. Each message now gets its own full
  // TOAST_DURATION_MS on screen; a message that arrives while one is showing
  // is queued instead of clobbering it. TOAST_QUEUE_MAX bounds the queue (not
  // the one currently visible) so a caller that fires many toasts in a burst
  // cannot pile up an unbounded backlog the user has to sit through -- the
  // OLDEST still-queued (not-yet-shown) message is dropped to make room.
  const TOAST_DURATION_MS = 3000;
  const TOAST_QUEUE_MAX = 3;
  let toastTimer = null;
  let toastQueue = [];
  function advanceToastQueue() {
    if (toastQueue.length === 0) return;
    const message = toastQueue.shift();
    status.textContent = message;
    status.classList.add('visible');
    toastTimer = window.setTimeout(() => {
      status.classList.remove('visible');
      // R4-15: clear the live region's text once the fade completes, not just
      // its visibility class -- otherwise an assistive-tech user who visits
      // #app's accessible text minutes later (or a route change that reads
      // the DOM) still finds a stale toast sitting there, looking current.
      status.textContent = '';
      toastTimer = null;
      advanceToastQueue();
    }, TOAST_DURATION_MS);
  }
  function showToast(message) {
    toastQueue.push(message);
    while (toastQueue.length > TOAST_QUEUE_MAX) toastQueue.shift();
    if (toastTimer === null) advanceToastQueue();
  }

  // V6-NEW-04: the save indicator's relative time ("Saved locally · 3s ago")
  // and each Restore row's relative "Nm ago" were only ever re-rendered from
  // an explicit setSaveState/setRecoveryEntries call -- with no timer
  // anywhere, both froze at whatever they said at the last write and kept
  // asserting a stale "just now" indefinitely while the user sat idle. This
  // ticks the labels forward every 30s, but only while there is a settled
  // save to describe (status 'saving'/'failed'/'unsaved' already update
  // synchronously and would only be confused by a periodic re-render).
  // Torn down on 'pagehide' (a page about to be discarded needs no more
  // ticks) and via the returned destroy(), which test code — and any future
  // caller that unmounts the shell — must call to avoid leaking the interval.
  let saveTickInterval = null;
  function tickSaveState() {
    if (saveState?.status !== 'saved') return;
    renderSaveState();
    // Rebuilding the Restore list while the Utilities menu is open would
    // destroy keyboard focus on a restore row twice a minute (red-team D1,
    // lesson 46). Relative times there refresh on the next open instead.
    if (utilityMenu.hidden) renderRecoveryEntries();
  }
  function startSaveTicker() {
    if (saveTickInterval !== null) return;
    saveTickInterval = window.setInterval(tickSaveState, 30000);
  }
  function stopSaveTicker() {
    if (saveTickInterval !== null) { window.clearInterval(saveTickInterval); saveTickInterval = null; }
  }
  startSaveTicker();
  function handlePagehide() { stopSaveTicker(); }
  window.addEventListener('pagehide', handlePagehide);

  return {
    main,
    showToast,
    setSaveState(nextState) { saveState = nextState || saveState; renderSaveState(); },
    setRecoveryEntries(entries) { recoveryEntries = Array.isArray(entries) ? entries : []; renderRecoveryEntries(); },
    setWorkflowProgress(progress) {
      workflowProgress = progress || { primary: [], assays: [], summary: {} };
      renderWorkflowStrip(); renderSwitcher(store.get()); renderNav(router.current()); renderFooter(router.current());
    },
    guidedAsideHost,
    setExplainStepHandler(handler) {
      explainStepHandler = typeof handler === 'function' ? handler : null;
      renderFooter(router.current());
    },
    setFeatureWalkthroughHandler(handler) {
      featureWalkthroughHandler = typeof handler === 'function' ? handler : null;
      featureWalkthrough.disabled = !featureWalkthroughHandler;
    },
    setGuidedAsideVisible(visible) {
      const isVisible = Boolean(visible);
      guidedAsideHost.hidden = !isVisible;
      body.classList.toggle('has-guided-aside', isVisible);
    },
    // Tears down the save-state ticker's interval and its pagehide listener.
    // main.js never remounts the shell today, but test code that renders it
    // repeatedly must call this to avoid leaking a live setInterval per test.
    destroy() {
      stopSaveTicker();
      window.removeEventListener('pagehide', handlePagehide);
    },
  };
}
