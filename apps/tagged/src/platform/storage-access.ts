/**
 * By default a content-script context may read `storage.local`, and Tagged injects functions into
 * pages: a compromised page renderer could reach the GitHub token and the local AI key. This limits
 * the area to extension pages and the worker. Chrome without the call keeps its default.
 */
export async function trustStorageOnly(area: unknown): Promise<void> {
  const local = area as
    | { setAccessLevel?: (options: { accessLevel: 'TRUSTED_CONTEXTS' }) => Promise<void> }
    | undefined;
  if (typeof local?.setAccessLevel !== 'function') return;
  try {
    await local.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' });
  } catch (error) {
    console.error('[tagged] could not restrict storage.local', error);
  }
}
