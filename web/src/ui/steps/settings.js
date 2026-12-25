import { APP_VERSION } from '../../core/version.js';
import { normalizeCustomOptions } from '../../core/customOptions.js';
import { removeCustomOption } from '../../engine/optionLists.js';

// Milliseconds an "armed" (first-click) clear-storage button waits for the
// confirming second click before disarming itself back to its normal label.
// A generous window, not a strict double-click: the whole point of arming
// rather than a single window.confirm() is to make the destructive click a
// deliberate SECOND decision, not a race against a dialog timer.
const CLEAR_STORAGE_ARM_MS = 6000;

function settingsButton(label, onClick, className = 'copy-button') { const node = document.createElement('button'); node.type = 'button'; node.className = className; node.textContent = label; node.addEventListener('click', onClick); return node; }

/**
 * A two-click "are you sure" button, for an action too destructive for the
 * plain window.confirm() used elsewhere in this app (New study / Restore
 * both explicitly say the current work is kept in Restore, with the three
 * most recent protected from automatic clean-up -- see persist.js's
 * PROTECTED_CAP -- clearing storage is the one action that is NOT true for,
 * since it deletes the restore ring itself). Reset to example used to belong
 * in that same list -- back when opening the example replaced whatever study was on
 * screen, its confirm dialog carried the identical promise. Now that opening
 * the example opens the separate practice tab (?demo=1, core/storageScope.js)
 * instead, it never touches the study open here at all, so there is nothing
 * for it to promise about this tab's work and it no longer belongs in this
 * comparison. There is no confirm-modal framework in this codebase to reach
 * for instead, and this needs no new dependency: the button's own label and
 * class carry the "armed" state, and a timer disarms it if the second click
 * never comes.
 */
function armedButton(label, armedLabel, onConfirm) {
  const node = document.createElement('button');
  node.type = 'button';
  node.className = 'copy-button settings-danger-button';
  node.textContent = label;
  let armed = false;
  let disarmTimer = null;
  function disarm() {
    armed = false;
    node.classList.remove('is-armed');
    node.textContent = label;
    if (disarmTimer) { window.clearTimeout(disarmTimer); disarmTimer = null; }
  }
  node.addEventListener('click', () => {
    if (!armed) {
      armed = true;
      node.classList.add('is-armed');
      node.textContent = armedLabel;
      disarmTimer = window.setTimeout(disarm, CLEAR_STORAGE_ARM_MS);
      return;
    }
    disarm();
    onConfirm();
  });
  return node;
}

// The pick-list pack has no 'modality' entry: those choices come from the
// technique registry, so its label lives here.
function customItemsListLabel(listId, optionLists) {
  if (listId === 'modality') return 'Modality';
  return optionLists?.[listId]?.label ?? listId;
}

// The items the user added to the built-in pick-lists, each removable. The
// section repaints itself: a customOptions write triggers no page re-render.
function customItemsSection(store, optionLists) {
  const section = document.createElement('section');

  function paint() {
    section.textContent = '';
    const heading = document.createElement('h2'); heading.className = 'overview-node-title'; heading.textContent = 'Your list items'; heading.setAttribute('tabindex', '-1');
    const help = document.createElement('p'); help.className = 'proposals-empty supporting-description'; help.textContent = 'Items you added to the built-in lists. Removing one takes it out of the list; answers that already use it keep their text.';
    section.append(heading, help);
    const custom = normalizeCustomOptions(store.get().customOptions);
    const buttons = [];
    for (const [listId, items] of Object.entries(custom)) {
      const label = customItemsListLabel(listId, optionLists);
      const listHeading = document.createElement('h3'); listHeading.textContent = label;
      const list = document.createElement('ul');
      for (const item of items) {
        const row = document.createElement('li'); row.className = 'overview-secondary-actions';
        const text = document.createElement('span'); text.textContent = item;
        const index = buttons.length;
        const remove = settingsButton('Remove', () => {
          store.setPath('customOptions', removeCustomOption(store.get().customOptions, listId, item), 'user');
          const remaining = paint();
          // The clicked button is gone; keep keyboard focus in the section.
          (remaining.buttons[Math.min(index, remaining.buttons.length - 1)] ?? remaining.heading).focus();
        });
        remove.setAttribute('aria-label', `Remove ${item} from ${label}`);
        buttons.push(remove);
        row.append(text, remove);
        list.append(row);
      }
      section.append(listHeading, list);
    }
    if (buttons.length === 0) {
      const empty = document.createElement('p'); empty.className = 'proposals-empty supporting-description'; empty.textContent = 'No items added yet. Lists on the measurement pages have an “Add your own…” entry.';
      section.append(empty);
    }
    return { heading, buttons };
  }

  paint();
  return section;
}

export const settingsStep = {
  id: 'settings', title: 'Settings', utility: true,
  render(main, store, options = {}) {
    main.textContent = '';
    const title = document.createElement('h1'); title.className = 'step-heading'; title.textContent = 'Settings';
    const intro = document.createElement('p'); intro.className = 'proposals-empty supporting-description'; intro.textContent = 'Project backups and storage management are kept here. Restore (previous saved versions) and the color theme are in the header/nav Utilities menu.';
    const actions = document.createElement('div'); actions.className = 'overview-secondary-actions';
    actions.append(settingsButton('Project backup (.micronaut.json, importable)', () => options.onExportProject?.()));
    const file = document.createElement('input'); file.type = 'file'; file.accept = '.json,application/json'; file.hidden = true; file.addEventListener('change', () => { const selected = file.files?.[0]; file.value = ''; if (selected) Promise.resolve(options.onImportProject?.(selected)).catch((err) => { console.error('Import completed but the page failed to refresh:', err); options.showToast?.('The project was imported, but the page could not refresh -- reload to see it.'); }); });
    actions.append(settingsButton('Import project backup', () => file.click()), file);
    actions.append(settingsButton('Start a blank study', () => { if (window.confirm('Start a blank study? Your current work is kept as a protected snapshot in Restore (Restore keeps five versions; the most recent snapshots are protected first).')) options.onNewBlank?.(); }));
    if (options.onClearAllStorage) {
      actions.append(armedButton(
        'Clear all stored data',
        'Click again to permanently clear all stored data',
        () => options.onClearAllStorage()
      ));
    }
    const storageNote = document.createElement('p');
    storageNote.className = 'proposals-empty supporting-description';
    storageNote.textContent = 'Clearing stored data removes the previously saved versions (Restore), walkthrough progress and onboarding answers for this tab, and frees up storage space if it is full or corrupted. Theme is kept. The study currently open is unaffected and is saved again as the first new version — download a project backup first if you want an off-browser copy.';
    const version = document.createElement('p');
    version.className = 'proposals-empty supporting-description';
    version.textContent = `Version ${APP_VERSION}`;
    main.append(title, intro, actions, storageNote, customItemsSection(store, options.optionLists), version);
  },
};
