import { describe, expect, it } from 'vitest';
import { composite, contrastRatio, groundBehind, parseColour, textContrast, withLowestContrast } from '../scripts/render-contrast.mjs';

// #686: the one colour parser every render and typography contrast check uses. Expected ratios
// are worked by hand from the WCAG 2 relative luminance formula, not by this module.

describe('parseColour (#686)', () => {
  it('reads rgb() and rgba() as the engines compute them', () => {
    expect(parseColour('rgb(232, 137, 43)')).toEqual({ r: 232, g: 137, b: 43, alpha: 1 });
    expect(parseColour('rgba(0, 0, 0, 0.5)')).toEqual({ r: 0, g: 0, b: 0, alpha: 0.5 });
    expect(parseColour('rgb(10 20 30 / 0.25)')).toEqual({ r: 10, g: 20, b: 30, alpha: 0.25 });
  });

  it('reads color(srgb …) channels from 0 to 1, with and without alpha', () => {
    expect(parseColour('color(srgb 0.5 0.1 0.1)')).toEqual({ r: 127.5, g: 25.5, b: 25.5, alpha: 1 });
    expect(parseColour('color(srgb 1 0 0.2 / 0.4)')).toEqual({ r: 255, g: 0, b: 51, alpha: 0.4 });
  });

  it('reads the hex form a token is written in', () => {
    expect(parseColour('#e8892b')).toEqual({ r: 232, g: 137, b: 43, alpha: 1 });
    expect(parseColour('#fff')).toEqual({ r: 255, g: 255, b: 255, alpha: 1 });
  });

  it.each([
    'oklch(0.7 0.1 200)',
    'color(display-p3 1 0 0)',
    'red',
    '',
    'rgb(10%, 0%, 0%)',
    'rgb(300, 0, 0)',
    'color(srgb 0.5 0.1)',
  ])('refuses %j rather than guess its channels', (value) => {
    expect(() => parseColour(value)).toThrow(/colour/i);
  });
});

describe('contrast against the ground behind text (#686)', () => {
  it('gives the WCAG ratio of two opaque colours', () => {
    expect(contrastRatio('rgb(255, 255, 255)', 'rgb(0, 0, 0)')).toBeCloseTo(21, 6);
    expect(contrastRatio('#777777', '#ffffff')).toBeCloseTo(4.478, 3);
  });

  it('reads a color(srgb …) ground at its real brightness, not as near-black', () => {
    // The 0.6.0 #596 misreading: 0.5 0.1 0.1 read as 0-255 is near-black, about 21:1 against white.
    expect(contrastRatio('rgb(255, 255, 255)', 'color(srgb 0.5 0.1 0.1)')).toBeCloseTo(10.155, 3);
  });

  it('composites translucent text over its ground', () => {
    expect(contrastRatio('rgba(255, 255, 255, 0.5)', 'rgb(0, 0, 0)')).toBeCloseTo(5.281, 3);
  });

  it('composites translucent layers down to the nearest opaque one', () => {
    expect(composite('rgba(255, 255, 255, 0.25)', 'color(srgb 0.2 0.4 0.6)'))
      .toEqual({ r: 102, g: 140.25, b: 178.5, alpha: 1 });
    expect(groundBehind(['rgba(0, 0, 0, 0)', 'rgba(255, 255, 255, 0.25)', 'rgb(51, 102, 153)', 'rgb(255, 0, 0)']))
      .toEqual({ r: 102, g: 140.25, b: 178.5, alpha: 1 });
    expect(textContrast({ color: '#e8892b', grounds: ['rgba(255, 255, 255, 0.25)', 'rgb(51, 102, 153)'] }))
      .toBeCloseTo(1.346, 3);
  });

  it('paints two translucent layers outermost first, so the layer nearest the text is on top (review N9)', () => {
    // Black, then 50% blue over it gives 0,0,127.5; 50% red over that gives 127.5,0,63.75.
    // Painting them the other way round would give 63.75,0,127.5.
    expect(groundBehind(['rgba(255, 0, 0, 0.5)', 'rgba(0, 0, 255, 0.5)', 'rgb(0, 0, 0)']))
      .toEqual({ r: 127.5, g: 0, b: 63.75, alpha: 1 });
  });

  it('refuses a colour whose channels are not numbers, so a NaN ratio can never pass a "< 4.5" check (review N4)', () => {
    // What a slice-and-split parser makes of color(srgb 0.5 0.1 0.1): NaN, and NaN < 4.5 is false.
    const sliced = 'color(srgb 0.5 0.1 0.1)'.slice(4, -1).split(',').map(Number);
    const scraped = { r: Number(sliced[0]), g: Number(sliced[1]), b: Number(sliced[2]), alpha: 1 };
    expect(() => contrastRatio(scraped, 'rgb(0, 0, 0)')).toThrow(/number/i);
    expect(() => contrastRatio('rgb(255, 255, 255)', scraped)).toThrow(/number/i);
    expect(() => composite({ r: 0, g: 0, b: 0, alpha: Number.NaN }, 'rgb(0, 0, 0)')).toThrow(/number/i);
    expect(() => groundBehind([{ r: 1, g: undefined, b: 1, alpha: 1 } as never])).toThrow(/number/i);
  });

  it('refuses a ground with no opaque layer, and a translucent ground', () => {
    expect(() => groundBehind(['rgba(0, 0, 0, 0)', 'rgba(255, 255, 255, 0.5)'])).toThrow(/opaque/);
    expect(() => contrastRatio('rgb(0, 0, 0)', 'rgba(255, 255, 255, 0.5)')).toThrow(/opaque/);
  });
});

describe('a render check\'s page measurement (#686)', () => {
  it('reduces its contrast samples to the lowest ratio, to two decimals, and the sample that gave it', () => {
    expect(withLowestContrast({ problems: [], contrastSamples: [
      { color: 'rgb(255, 255, 255)', grounds: ['rgb(0, 0, 0)'] },
      { color: '#777777', grounds: ['rgba(0, 0, 0, 0)', 'rgb(255, 255, 255)'] },
    ] })).toEqual({ problems: [], minContrast: 4.48,
      minContrastSample: { color: '#777777', ground: { r: 255, g: 255, b: 255, alpha: 1 } } });
  });

  it('refuses a view that measured no text unless it declares itself textless on purpose (review N10)', () => {
    // A view whose text selectors matched nothing used to score Infinity and pass.
    expect(() => withLowestContrast({ problems: [], contrastSamples: [] })).toThrow(/no text/i);
    expect(withLowestContrast({ problems: [], textless: true, contrastSamples: [] }))
      .toEqual({ problems: [], textless: true, minContrast: Infinity });
    expect(() => withLowestContrast({ problems: [], textless: true, contrastSamples: [
      { color: 'rgb(255, 255, 255)', grounds: ['rgb(0, 0, 0)'] },
    ] })).toThrow(/textless/i);
  });

  it('passes a missing view through, for the check to report it as missing', () => {
    expect(withLowestContrast({ missing: true })).toEqual({ missing: true });
  });
});
