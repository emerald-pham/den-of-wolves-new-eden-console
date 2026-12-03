// Rendered whole-word measurement shared by the offline large-text harness
// (console-large-text.browser.test.mjs) and the live emulator large-text proof (#617).

// Each word split across lines inside the visible matches of `selector`, with the
// character positions where a new line starts. A break straight after a written
// hyphen (or soft hyphen) is a hyphenation point. Any other break counts as one
// only when the engine still makes it with anywhere-breaking switched off, which
// leaves hyphenation as its only way into a word.
export async function measureWordBreaks(page, selector, within = '.console-workspace') {
  return page.evaluate(({selector, within}) => {
    const visible = (element) => {
      const style = getComputedStyle(element);
      const box = element.getBoundingClientRect();
      return style.display !== 'none' && style.visibility !== 'hidden' && box.width > 2 && box.height > 2;
    };
    const lineStarts = (node, start, length) => {
      const starts = [];
      let top = null;
      for (let index = start; index < start + length; index += 1) {
        const range = document.createRange();
        range.setStart(node, index);
        range.setEnd(node, index + 1);
        const rect = range.getClientRects()[0];
        if (!rect || rect.width === 0) continue;
        if (top !== null && Math.abs(rect.top - top) > 2) starts.push(index - start);
        top = rect.top;
      }
      return starts;
    };
    const splits = [];
    for (const element of document.querySelectorAll(selector)) {
      if (!element.closest(within) || !visible(element)) continue;
      const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        for (const match of node.data.matchAll(/\S+/g)) {
          const breaks = lineStarts(node, match.index, match[0].length);
          if (breaks.length === 0) continue;
          const written = breaks.filter((at) => /[-\u2010\u00ad]/.test(match[0][at - 1]));
          const rest = breaks.filter((at) => !written.includes(at));
          let hyphenated = [];
          if (rest.length > 0) {
            const previous = [element.style.overflowWrap, element.style.wordBreak];
            element.style.setProperty('overflow-wrap', 'normal', 'important');
            element.style.setProperty('word-break', 'normal', 'important');
            const kept = lineStarts(node, match.index, match[0].length);
            [element.style.overflowWrap, element.style.wordBreak] = previous;
            hyphenated = rest.filter((at) => kept.includes(at));
          }
          const label = element.textContent.trim().replace(/\s+/g, ' ').slice(0, 40);
          splits.push({word: match[0], label, tag: element.tagName.toLowerCase(),
            breaks, hyphenationPoints: [...written, ...hyphenated]});
        }
      }
    }
    return splits;
  }, {selector, within});
}

export const shownSplit = ({tag, label, word, breaks}) =>
  `${tag} "${label}": "${breaks.reduce((text, at, index) => `${text.slice(0, at + index * 3)} / ${text.slice(at + index * 3)}`, word)}"`;

export const READABLE_TEXT = ['h1', 'h2', 'h3', 'h4', 'h5', 'p', 'li', 'label', 'strong', 'span', 'dt', 'dd', 'button', 'summary'].join(',');
export const unhyphenatedSplits = (splits) => splits
  .filter(({breaks, hyphenationPoints}) => breaks.some((at) => !hyphenationPoints.includes(at)));
