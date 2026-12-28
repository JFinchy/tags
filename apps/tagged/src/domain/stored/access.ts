/** Chrome's permission for one website's address: ports cannot be named. */
export const hostAccess = (origin: string): string => {
  const { protocol, hostname } = new URL(origin);
  return `${protocol}//${hostname}/*`;
};
