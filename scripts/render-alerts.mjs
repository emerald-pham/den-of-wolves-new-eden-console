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

/** An alertdialog's words without its controls' labels, which change while a dismissal is in flight. */
function alertWords(dialog) {
  const copy = dialog.cloneNode(true);
  copy.querySelectorAll('button').forEach((button) => button.remove());
  return copy.textContent.replace(/\s+/g, ' ').trim();
}

/**
 * Dismiss every open alertdialog through its own button whose name starts with "Dismiss", waiting for
 * each to close. Returns what was dismissed ({ round, title, words, control }, where `words` is the alert's
 * text without its controls); refuses an alertdialog that has no Dismiss control or does not close, so
 * a view is never read under one.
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
    // This dialog itself, so a second alert still open behind it is not taken for this one. React keeps
    // one element and swaps the next alert into it, so the alert has gone once the element is hidden or
    // it shows different words with its controls ready again; the same words again are a refusal.
    const element = await dialog.elementHandle();
    const words = await element.evaluate(alertWords);
    await control.click({ timeout: timeoutMs });
    await page.waitForFunction(([dialogElement, before]) => {
      const rect = dialogElement.getBoundingClientRect();
      if (!dialogElement.isConnected || rect.width === 0 || rect.height === 0) return true;
      const style = getComputedStyle(dialogElement);
      if (style.visibility === 'hidden' || style.display === 'none') return true;
      if ([...dialogElement.querySelectorAll('button')].some((button) => button.disabled)) return false;
      const copy = dialogElement.cloneNode(true); // alertWords, which cannot be passed into the page
      copy.querySelectorAll('button').forEach((button) => button.remove());
      return copy.textContent.replace(/\s+/g, ' ').trim() !== before;
    }, [element, words], { timeout: timeoutMs, polling: 100 }).catch(() => {
      throw new Error(`The alertdialog "${title}" did not close after "${name}".`);
    });
    dismissed.push({ round: round + 1, title, words, control: name });
  }
  throw new Error(`Alertdialogs kept opening: ${dismissed.map(({ title }) => title).join(', ')}.`);
}

/**
 * Read a view only when no alertdialog covers the element `selector` names (review F1): `{ covered }`, with
 * `read` never called, when one does; otherwise `{ covered: [], result }` with what `read` returned.
 */
export async function readUnlessCovered(page, selector, read) {
  const covered = await alertsCovering(page, selector);
  if (covered.length) return { covered };
  return { covered: [], result: await read() };
}

/** The problems of one rendered view: a missing target, the layout problems, and text contrast below 4.5:1. */
export function sweepProblems(result, selector) {
  if (result?.missing) return [`${selector} is not on the page`];
  return [...(result?.problems ?? []),
    ...(result?.minContrast < 4.5 ? [`text contrast ${result.minContrast}:1 below 4.5:1`] : [])];
}
