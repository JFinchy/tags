import { describe, expect, it } from 'vitest';
import { canChangeFromDialog, rectShifted } from './change-guard';

describe('change-guard', () => {
  const base = {
    visible: true,
    focused: true,
    unobstructed: true,
    expectedRect: { left: 100, top: 80, width: 640, height: 420 },
    currentRect: { left: 100, top: 80, width: 640, height: 420 },
  };

  it('allows a visible, focused, unobstructed, unmoved dialog', () => {
    expect(canChangeFromDialog(base)).toEqual({ allowed: true });
  });

  it('refuses when hidden', () => {
    expect(canChangeFromDialog({ ...base, visible: false })).toEqual({
      allowed: false,
      reason: 'hidden',
    });
  });

  it('refuses when unfocused', () => {
    expect(canChangeFromDialog({ ...base, focused: false })).toEqual({
      allowed: false,
      reason: 'unfocused',
    });
  });

  it('refuses when covered by the page', () => {
    expect(canChangeFromDialog({ ...base, unobstructed: false })).toEqual({
      allowed: false,
      reason: 'covered',
    });
  });

  it('refuses when moved or resized more than 1px', () => {
    expect(
      canChangeFromDialog({
        ...base,
        currentRect: { left: 103, top: 80, width: 640, height: 420 },
      })
    ).toEqual({ allowed: false, reason: 'moved' });
    expect(
      rectShifted(
        { left: 10, top: 10, width: 100, height: 100 },
        { left: 11, top: 10, width: 100, height: 100 }
      )
    ).toBe(false);
    expect(
      rectShifted(
        { left: 10, top: 10, width: 100, height: 100 },
        { left: 10, top: 12, width: 100, height: 100 }
      )
    ).toBe(true);
  });
});
