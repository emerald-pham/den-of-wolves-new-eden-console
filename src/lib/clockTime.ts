/**
 * A server instant as the reader's local clock time, the way player consoles show clock times
 * (`toLocaleTimeString`). Render it inside `<time dateTime={instant}>` so machines keep the
 * ISO instant (ticket 617).
 */
export function clockTime(instant: string): string {
  const value = new Date(instant);
  return Number.isFinite(value.getTime()) ? value.toLocaleTimeString() : 'Time unavailable';
}
