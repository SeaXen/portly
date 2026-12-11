import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { AppGlyph, glyphFor } from './AppGlyph';

describe('AppGlyph (Task 3.2)', () => {
  it('computes deterministic gradient and uppercased first alphanumeric initial', () => {
    const g1 = glyphFor('  jellyfin');
    const g2 = glyphFor('  jellyfin');
    expect(g1).toEqual(g2);
    expect(g1.initial).toBe('J');
    expect(g1.gradient).toHaveLength(2);
  });

  it('renders an aria-hidden glyph tile with the initial', () => {
    render(<AppGlyph name="Grafana" size={48} />);
    const el = screen.getByText('G');
    expect(el.closest('[aria-hidden="true"]')).toBeTruthy();
  });
});
