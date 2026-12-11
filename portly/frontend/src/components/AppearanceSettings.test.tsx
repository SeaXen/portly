import { describe, expect, it, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { AppearanceSettings } from './AppearanceSettings';
import { SystemPortsChip } from './SystemPortsChip';

describe('AppearanceSettings & SystemPortsChip (Task 3.3)', () => {
  it('renders 6 layout radios with d checked and supports click and arrow keys', () => {
    const onChange = vi.fn();
    render(
      <AppearanceSettings
        layout="d"
        theme="dark"
        accent="#7C93FF"
        showSystemPorts={false}
        onChange={onChange}
      />,
    );

    const layoutGroup = screen.getByRole('radiogroup', { name: /Layout/i });
    const radios = Array.from(layoutGroup.querySelectorAll('[role="radio"]'));
    expect(radios).toHaveLength(6);

    const dRadio = screen.getByRole('radio', { name: /Compact Dock/i });
    expect(dRadio.getAttribute('aria-checked')).toBe('true');

    fireEvent.click(screen.getByRole('radio', { name: /App Store/i }));
    expect(onChange).toHaveBeenCalledWith({ layout: 'a' });

    fireEvent.keyDown(dRadio, { key: 'ArrowRight' });
    expect(onChange).toHaveBeenCalledWith({ layout: 'e' });
  });

  it('renders 10 themes plus System and marks current theme aria-checked', () => {
    const onChange = vi.fn();
    render(
      <AppearanceSettings
        layout="d"
        theme="nord"
        accent="#88C0D0"
        showSystemPorts={false}
        onChange={onChange}
      />,
    );

    const themeGroup = screen.getByRole('radiogroup', { name: /Theme/i });
    const radios = Array.from(themeGroup.querySelectorAll('[role="radio"]'));
    expect(radios).toHaveLength(11);
    expect(screen.getByRole('radio', { name: /Nord/i }).getAttribute('aria-checked')).toBe('true');

    fireEvent.click(screen.getByRole('radio', { name: /Dracula/i }));
    expect(onChange).toHaveBeenCalledWith({ theme: 'dracula' });
  });

  it('SystemPortsChip toggles aria-pressed and shows count', () => {
    const onToggle = vi.fn();
    const { rerender } = render(<SystemPortsChip count={4} shown={false} onToggle={onToggle} />);
    const btn = screen.getByRole('button', { name: /Show system ports \(4\)/i });
    expect(btn.getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(btn);
    expect(onToggle).toHaveBeenCalledTimes(1);

    rerender(<SystemPortsChip count={4} shown={true} onToggle={onToggle} />);
    expect(screen.getByRole('button', { name: /Hide system ports \(4\)/i }).getAttribute('aria-pressed')).toBe('true');
  });
});
