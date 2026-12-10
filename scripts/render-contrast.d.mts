export interface Colour { r: number; g: number; b: number; alpha: number }
export type ColourInput = string | Colour;
export function parseColour(value: string): Colour;
export function composite(top: ColourInput, ground: ColourInput): Colour;
export function groundBehind(layers: readonly ColourInput[]): Colour;
export function contrastRatio(foreground: ColourInput, ground: ColourInput): number;
export function textContrast(sample: { color: ColourInput; grounds: readonly ColourInput[] }): number;

export const CONTRAST_SAMPLE_FORMAT: string;
/** A painted ::before or ::after of an element: its background colour and whether it has an image. */
export interface PseudoPaint { pseudo: string; color: string; image: boolean }
/** One background layer, from the text element outward. */
export interface SampleLayer {
  node: string; color: string; image: boolean; pseudo: readonly PseudoPaint[];
  opacity: number; filter: boolean; blend: boolean;
}
/** A painted element at the text's points that is not the text, its content or an ancestor. */
export interface SampleOverlay {
  node: string; color: string; image: boolean; pseudo: readonly PseudoPaint[];
  /** Above the text itself. */
  aboveText: boolean;
  /** The index in `layers` of the nearest ancestor it paints above. */
  aboveLayer: number;
}
/** What renderContrastSample(element) returns in the page. */
export interface ContrastSample {
  format: string; index: number; color: string;
  layers: readonly SampleLayer[]; overlays: readonly SampleOverlay[]; hitTested: boolean;
}
export function groundUnreadable(sample: ContrastSample): { refused: string[]; pixels: string[] };
export interface ContrastFields {
  minContrast: number;
  minContrastSample?: { color: string; ground: Colour; method: 'layers' | 'pixels'; unreadable?: string[] };
}
export function withLowestContrast<T extends { contrastSamples: readonly unknown[] }>(measured: T):
  Omit<T, 'contrastSamples'> & ContrastFields;
export function withLowestContrast<T extends object>(measured: T): T;

/** The script measureContrast evaluates in the page to define renderContrastSample. */
export const CONTRAST_SAMPLER_SOURCE: string;
export function decodePng(png: Buffer): { width: number; height: number; pixel(x: number, y: number): Colour };
/** The page a render check drives (a Playwright Page). */
export interface ContrastPage {
  evaluate<R, A>(fn: string | ((arg: A) => R | Promise<R>), arg?: A): Promise<R>;
  screenshot(options: object): Promise<Buffer>;
}
export function measureContrast<T extends object>(page: ContrastPage, measure: () => Promise<T>):
  Promise<T extends { contrastSamples: readonly unknown[] } ? Omit<T, 'contrastSamples'> & ContrastFields : T>;
