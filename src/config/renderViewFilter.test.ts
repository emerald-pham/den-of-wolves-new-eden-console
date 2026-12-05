import { describe, expect, it } from 'vitest';
import { selectRenderViews } from '../../scripts/render-view-filter.mjs';

// #645: a rendered check's diagnostic filter must never narrow a run to nothing and still pass.
const VIEWS = [{ name: 'union-console' }, { name: 'press-undocked' }, { name: 'held-joiner-press' }];

describe('rendered check view filter', () => {
  it('checks every view when the filter is unset', () => {
    expect(selectRenderViews(VIEWS, undefined, 'PROMPT_645_ONLY').map((view) => view.name))
      .toEqual(['union-console', 'press-undocked', 'held-joiner-press']);
  });

  it('checks only the named views', () => {
    expect(selectRenderViews(VIEWS, 'press-undocked,union-console', 'PROMPT_645_ONLY').map((view) => view.name))
      .toEqual(['union-console', 'press-undocked']);
  });

  it('refuses an empty filter instead of checking nothing', () => {
    expect(() => selectRenderViews(VIEWS, '', 'PROMPT_645_ONLY'))
      .toThrow('PROMPT_645_ONLY is set but names no view. Unset it to check every view, or name one of: ' +
        'union-console, press-undocked, held-joiner-press.');
    expect(() => selectRenderViews(VIEWS, ' , ', 'PROMPT_645_ONLY')).toThrow('PROMPT_645_ONLY is set but names no view.');
  });

  it('refuses a filter that names a view the script does not have', () => {
    expect(() => selectRenderViews(VIEWS, 'press-undocked,union-consle', 'PROMPT_645_ONLY'))
      .toThrow('PROMPT_645_ONLY names no such view: union-consle. Known views: ' +
        'union-console, press-undocked, held-joiner-press.');
  });
});
