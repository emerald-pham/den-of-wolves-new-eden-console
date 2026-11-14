import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import SiteAccessGate from './SiteAccessGate';

// "wolf pack 7", hashed independently with Node's crypto module.
const TEST_PASSWORD_HASH = '53fc70b1aa647f248b02f5abd2b5d2e0d547c3421570537e808812877cb331d5';
const locked = { active: true, unlocked: false, passwordHash: TEST_PASSWORD_HASH } as const;

beforeEach(() => {
  localStorage.clear();
});

describe('SiteAccessGate', () => {
  it('shows only the entry screen while the site is locked', () => {
    render(<SiteAccessGate access={locked}><p>Console content</p></SiteAccessGate>);

    expect(screen.getByRole('heading', { name: /Den of Wolves: New Eden/i })).toBeInTheDocument();
    const field = screen.getByLabelText('Site password');
    expect(field).toHaveAttribute('type', 'password');
    expect(screen.getByRole('button', { name: 'Unlock' })).toBeInTheDocument();
    expect(screen.getByText('Ask your GM for the site password.')).toBeInTheDocument();
    expect(screen.queryByText('Console content')).not.toBeInTheDocument();
    expect(screen.queryAllByRole('link')).toEqual([]);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('says the password is incorrect and stays locked on a miss', async () => {
    const user = userEvent.setup();
    render(<SiteAccessGate access={locked}><p>Console content</p></SiteAccessGate>);

    await user.type(screen.getByLabelText('Site password'), 'wolf pack 8');
    await user.click(screen.getByRole('button', { name: 'Unlock' }));

    expect(screen.getByRole('alert')).toHaveTextContent('Incorrect site password');
    expect(screen.queryByText('Console content')).not.toBeInTheDocument();
  });

  it('describes the field with the miss and announces every later miss again', async () => {
    const user = userEvent.setup();
    render(<SiteAccessGate access={locked}><p>Console content</p></SiteAccessGate>);
    const field = screen.getByLabelText('Site password');

    await user.type(field, 'wolf pack 8{Enter}');
    expect(field).toHaveAccessibleDescription(/Incorrect site password/);
    expect(field).toHaveAccessibleDescription(/Ask your GM for the site password\./);
    const firstAlert = screen.getByRole('alert');
    expect(firstAlert.closest('form')).toBe(field.closest('form'));

    await user.clear(field);
    await user.type(field, 'wolf pack 9{Enter}');
    // A fresh live region is what makes a screen reader speak the repeat.
    const secondAlert = screen.getByRole('alert');
    expect(secondAlert).toHaveTextContent('Incorrect site password');
    expect(secondAlert).not.toBe(firstAlert);
    expect(firstAlert).not.toBeInTheDocument();
  });

  it('unlocks from the keyboard with the password in any case and continues to the content', async () => {
    const user = userEvent.setup();
    const onUnlock = vi.fn();
    render(
      <SiteAccessGate access={locked} onUnlock={onUnlock}><p>Console content</p></SiteAccessGate>,
    );

    await user.tab();
    expect(screen.getByLabelText('Site password')).toHaveFocus();
    await user.keyboard('  WOLF Pack 7 {Enter}');

    expect(await screen.findByText('Console content')).toBeInTheDocument();
    expect(screen.queryByLabelText('Site password')).not.toBeInTheDocument();
    expect(onUnlock).toHaveBeenCalledTimes(1);
  });

  it('renders the content directly when the gate is inactive or the browser is already unlocked', () => {
    const { unmount } = render(
      <SiteAccessGate access={{ ...locked, active: false, unlocked: true }}><p>Console content</p></SiteAccessGate>,
    );
    expect(screen.getByText('Console content')).toBeInTheDocument();
    unmount();

    render(<SiteAccessGate access={{ ...locked, unlocked: true }}><p>Console content</p></SiteAccessGate>);
    expect(screen.getByText('Console content')).toBeInTheDocument();
    expect(screen.queryByLabelText('Site password')).not.toBeInTheDocument();
  });
});
