export interface Colour { r: number; g: number; b: number; alpha: number }
export type ColourInput = string | Colour;
export function parseColour(value: string): Colour;
export function composite(top: ColourInput, ground: ColourInput): Colour;
export function groundBehind(layers: readonly ColourInput[]): Colour;
export function contrastRatio(foreground: ColourInput, ground: ColourInput): number;
export function textContrast(sample: { color: ColourInput; grounds: readonly ColourInput[] }): number;
export function withLowestContrast<T extends object>(measured: T): T | (Omit<T, 'contrastSamples'> & {
  minContrast: number; minContrastSample?: { color: ColourInput; ground: Colour } });
