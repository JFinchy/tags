import { describe, expect, it, vi } from 'vitest';
import { trustStorageOnly } from './storage-access';

describe('who may read storage.local', () => {
  it('is extension pages only, asked of the area itself', async () => {
    const area = {
      setAccessLevel: vi.fn(function (this: unknown) {
        expect(this).toBe(area);
        return Promise.resolve();
      }),
    };
    await trustStorageOnly(area);
    expect(area.setAccessLevel).toHaveBeenCalledWith({ accessLevel: 'TRUSTED_CONTEXTS' });
  });

  it('does nothing where Chrome has no such call', async () => {
    await expect(trustStorageOnly({})).resolves.toBeUndefined();
    await expect(trustStorageOnly(undefined)).resolves.toBeUndefined();
  });

  it('never stops the worker if the call is refused', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    await trustStorageOnly({ setAccessLevel: () => Promise.reject(new Error('no')) });
    expect(error).toHaveBeenCalled();
    error.mockRestore();
  });
});
