const NAME_KEY = 'snowflake.name.v1';

let dialog: HTMLDialogElement | null = null;

function getDialog(): HTMLDialogElement {
  if (dialog) return dialog;
  dialog = document.createElement('dialog');
  dialog.className = 'modal modal-small';
  dialog.setAttribute('aria-labelledby', 'name-title');
  dialog.innerHTML = `
    <form method="dialog" class="modal-inner">
      <header>
        <h2 id="name-title">Name your snowflake</h2>
      </header>
      <input class="name-input" name="name" type="text" maxlength="60" autocomplete="off"
        placeholder="e.g. Frosty Star" aria-labelledby="name-title" />
      <p class="name-hint"></p>
      <footer>
        <button class="btn" type="submit" value="cancel" formnovalidate>Cancel</button>
        <button class="btn btn-primary" type="submit" value="save">Save</button>
      </footer>
    </form>`;
  document.body.appendChild(dialog);
  // Enter in the box means Save (otherwise the form's first button, Cancel, would win).
  const d = dialog;
  d.querySelector<HTMLInputElement>('.name-input')!.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      d.close('save');
    }
  });
  return dialog;
}

/** Turn a name into a safe file name (without extension). */
export function fileNameFor(name: string): string {
  const clean = name
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^\.+/, '');
  return clean || 'Snowflake';
}

/**
 * Ask for the snowflake's name before saving. Resolves to the file name to
 * use (without extension), or null if cancelled. Remembers the last name.
 */
export function askName(what: string): Promise<string | null> {
  const dlg = getDialog();
  const input = dlg.querySelector<HTMLInputElement>('.name-input')!;
  dlg.querySelector<HTMLParagraphElement>('.name-hint')!.textContent = `Saving ${what}.`;
  input.value = localStorage.getItem(NAME_KEY) ?? '';
  dlg.returnValue = '';
  dlg.showModal();
  input.focus();
  input.select();

  return new Promise((resolve) => {
    dlg.addEventListener(
      'close',
      () => {
        if (dlg.returnValue !== 'save') return resolve(null);
        const name = input.value.trim();
        try {
          localStorage.setItem(NAME_KEY, name);
        } catch {
          /* not important */
        }
        resolve(fileNameFor(name));
      },
      { once: true },
    );
  });
}
