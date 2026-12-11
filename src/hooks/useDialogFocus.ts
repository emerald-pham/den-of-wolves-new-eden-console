import { useLayoutEffect, useRef, type RefObject } from 'react';

const FOCUSABLE_SELECTOR = [
  'button:not([disabled])',
  'input:not([disabled])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[href]',
  '[tabindex]:not([tabindex="-1"])',
].join(', ');

const MODAL_SELECTOR = '[role="dialog"][aria-modal="true"], [role="alertdialog"][aria-modal="true"]';

/** `focusVisible` is in the HTML focus options; TypeScript's DOM library does not list it yet. */
interface KeyboardFocusOptions extends FocusOptions {
  readonly focusVisible?: boolean;
}

/**
 * Tab moves focus by script inside the trap. A dialog opened by a pointer has no focus ring yet, and WebKit then
 * draws none on the controls Tab reaches by script either, so Tab's moves ask for the ring (ticket 617, 0.6.0
 * typography review N1).
 */
const KEYBOARD_FOCUS: KeyboardFocusOptions = { focusVisible: true };

export interface UseDialogFocusOptions {
  readonly open: boolean;
  readonly dialogRef: RefObject<HTMLElement | null>;
  readonly restoreRef?: RefObject<HTMLElement | null>;
  readonly initialFocusRef?: RefObject<HTMLElement | null>;
  readonly onEscape?: () => void;
  /** Rebind and refocus when a modal is replaced without closing first. */
  readonly dialogKey?: string | number | boolean | null;
}

/** Inert content (the console under a held cycle briefing) is out of focus and keyboard reach. */
function isInert(element: Element): boolean {
  return element.closest('[inert]') !== null;
}

function isFocusable(element: HTMLElement | null | undefined): element is HTMLElement {
  return Boolean(element && element !== document.body && element !== document.documentElement &&
    element.isConnected && !element.hasAttribute('disabled') && !isInert(element));
}

function restoreFocus(target: HTMLElement | null, fallback: HTMLElement | null | undefined): void {
  if (isFocusable(target)) {
    target.focus();
    return;
  }
  if (isFocusable(fallback)) {
    fallback.focus();
    return;
  }
  const pageControl = [...document.querySelectorAll<HTMLElement>(
    'main button:not([disabled]), main a[href], main [tabindex]:not([tabindex="-1"])',
  )].find(isFocusable);
  pageControl?.focus();
}

/**
 * Keep one currently visible modal keyboard-contained and return focus to the
 * control that opened it. DOM order makes nested confirmations topmost, so an
 * underlying dialog never steals focus from the active confirmation.
 */
export function useDialogFocus({
  open,
  dialogRef,
  restoreRef,
  initialFocusRef,
  onEscape,
  dialogKey,
}: UseDialogFocusOptions): void {
  const previouslyFocused = useRef<HTMLElement | null>(null);
  const wasOpen = useRef(false);
  const mounted = useRef(false);
  const onEscapeRef = useRef(onEscape);
  const restoreRefRef = useRef(restoreRef);
  const initialFocusRefRef = useRef(initialFocusRef);
  onEscapeRef.current = onEscape;
  restoreRefRef.current = restoreRef;
  initialFocusRefRef.current = initialFocusRef;

  useLayoutEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      const target = previouslyFocused.current;
      const fallback = restoreRefRef.current?.current;
      // Wait until removal and parent inert-state updates finish. A StrictMode
      // effect replay remounts immediately and must not restore behind a modal.
      queueMicrotask(() => {
        if (!mounted.current && wasOpen.current) restoreFocus(target, fallback);
      });
    };
  }, []);

  useLayoutEffect(() => {
    if (!open) {
      if (wasOpen.current) {
        const restoreTarget = previouslyFocused.current;
        previouslyFocused.current = null;
        restoreFocus(restoreTarget, restoreRefRef.current?.current);
      }
      wasOpen.current = false;
      return undefined;
    }

    const wasAlreadyOpen = wasOpen.current;
    wasOpen.current = true;
    if (!wasAlreadyOpen) {
      const active = document.activeElement;
      previouslyFocused.current = restoreRefRef.current?.current ?? (
        active instanceof HTMLElement ? active : null
      );
    }

    const dialog = dialogRef.current;
    if (!dialog) return undefined;

    const getFocusable = (): HTMLElement[] => [
      ...dialog.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR),
    ];
    // An inert modal is hidden under a held briefing: it is never topmost, so it neither
    // claims Tab and Escape nor pulls focus back from the hold or a live dialog.
    const isTopmost = (): boolean => {
      const modals = [...document.querySelectorAll<HTMLElement>(MODAL_SELECTOR)].filter((modal) => !isInert(modal));
      return modals.at(-1) === dialog;
    };
    const focusFirst = (): void => {
      const requested = initialFocusRefRef.current?.current;
      if (requested && dialog.contains(requested) && isFocusable(requested)) {
        requested.focus();
        return;
      }
      const first = getFocusable()[0];
      if (first) {
        first.focus();
        return;
      }
      if (!dialog.hasAttribute('tabindex')) dialog.setAttribute('tabindex', '-1');
      dialog.focus();
    };
    const onFocusIn = (event: FocusEvent): void => {
      if (!isTopmost() || dialog.contains(event.target as Node)) return;
      focusFirst();
    };
    const onKeyDown = (event: KeyboardEvent): void => {
      if (!isTopmost()) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        onEscapeRef.current?.();
        return;
      }
      if (event.key !== 'Tab') return;
      const focusable = getFocusable();
      if (focusable.length === 0) {
        event.preventDefault();
        focusFirst();
        return;
      }
      const current = document.activeElement;
      const currentIndex = focusable.indexOf(current as HTMLElement);
      if (currentIndex < 0) {
        event.preventDefault();
        if (current instanceof Node && dialog.contains(current) && focusable.length > 0) {
          focusable[event.shiftKey ? focusable.length - 1 : 0]?.focus(KEYBOARD_FOCUS);
        } else {
          focusFirst();
        }
        return;
      }
      const nextIndex = event.shiftKey
        ? (currentIndex === 0 ? focusable.length - 1 : currentIndex - 1)
        : (currentIndex === focusable.length - 1 ? 0 : currentIndex + 1);
      event.preventDefault();
      focusable[nextIndex]?.focus(KEYBOARD_FOCUS);
    };

    // A replaced dialog keeps the opener restoration target, but starts its
    // own focus cycle with the new first control.
    focusFirst();
    document.addEventListener('focusin', onFocusIn);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('focusin', onFocusIn);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [dialogKey, dialogRef, open]);
}
