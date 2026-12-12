// 0.6.4 (#596 F2, #530): rendered checks and open alertdialogs. The GM survivor-threshold alert (an
// `alertdialog` that fills the screen) can open over a facilitator view at any time; it is the intended
// prompt, so a render clears it as a facilitator would, through its own Dismiss control, and records
// that it did. A view whose target still sits under an open alertdialog is a problem, never a reading.

/** The title of each open alertdialog that does not contain the element `selector` names. */
export function alertsCovering(page, selector) {
  return page.evaluate((selector) => {
    const target = document.querySelector(selector);
    const visible = (element) => {
      const rect = element.getBoundingClientRect();
      const style = getComputedStyle(element);
      return rect.width > 0 && rect.height > 0 && style.visibility !== 'hidden' && style.display !== 'none';
    };
    const title = (dialog) => {
      const labelledBy = dialog.getAttribute('aria-labelledby');
      const labelled = labelledBy ? document.getElementById(labelledBy)?.textContent?.trim() : '';
      return labelled || dialog.getAttribute('aria-label') || dialog.textContent.trim().slice(0, 60);
    };
    return [...document.querySelectorAll('[role="alertdialog"]')]
      .filter((dialog) => visible(dialog) && !(target && dialog.contains(target)))
      .map(title);
  }, selector);
}

/**
 * Dismiss every open alertdialog through its own button whose name starts with "Dismiss", waiting for
 * each to close. Returns what was dismissed ({ title, control }); refuses an alertdialog that has no
 * Dismiss control or does not close, so a view is never read under one.
 */
export async function dismissOpenAlerts(page, { timeoutMs = 15_000 } = {}) {
  const dismissed = [];
  for (let round = 0; round < 5; round += 1) {
    const dialog = page.locator('[role="alertdialog"]:visible').first();
    if (await dialog.count() === 0) return dismissed;
    const title = await dialog.evaluate((element) => {
      const labelledBy = element.getAttribute('aria-labelledby');
      const labelled = labelledBy ? document.getElementById(labelledBy)?.textContent?.trim() : '';
      return labelled || element.getAttribute('aria-label') || element.textContent.trim().slice(0, 60);
    });
    const control = dialog.getByRole('button', { name: /^Dismiss\b/ }).first();
    if (await control.count() === 0) throw new Error(`The alertdialog "${title}" is open with no Dismiss control.`);
    const name = (await control.innerText()).trim();
    // This dialog itself, so a second alert still open behind it is not taken for this one.
    const element = await dialog.elementHandle();
    await control.click({ timeout: timeoutMs });
    await element.waitForElementState('hidden', { timeout: timeoutMs }).catch(() => {
      throw new Error(`The alertdialog "${title}" did not close after "${name}".`);
    });
    dismissed.push({ title, control: name });
  }
  throw new Error(`Alertdialogs kept opening: ${dismissed.map(({ title }) => title).join(', ')}.`);
}

/** The problems of one rendered view: a missing target, the layout problems, and text contrast below 4.5:1. */
export function sweepProblems(result, selector) {
  if (result?.missing) return [`${selector} is not on the page`];
  return [...(result?.problems ?? []),
    ...(result?.minContrast < 4.5 ? [`text contrast ${result.minContrast}:1 below 4.5:1`] : [])];
}
