/**
 * Bundled Lucide icons (ISC) and Tagged logo matching `docs/reset/mockups/2026-12-ui-v2.html`
 * verbatim (`tags-d0t7`). Pure React SVG elements: zero downloads and zero raw HTML injection.
 */
export const ICON_NAMES = [
  'home',
  'more',
  'gear',
  'grow',
  'shrink',
  'x',
  'back',
  'pin',
  'right',
  'down',
  'sound',
  'leaf',
  'big',
  'short',
  'grid',
  'search',
  'think',
  'plus',
  'check',
  'empty',
  'play',
] as const;

export type IconName = (typeof ICON_NAMES)[number];

function IconGlyph({ name }: { name: IconName }) {
  switch (name) {
    case 'home':
      return (
        <>
          <path d="M15 21v-8a1 1 0 0 0-1-1h-4a1 1 0 0 0-1 1v8" />
          <path d="M3 10a2 2 0 0 1 .709-1.528l7-6a2 2 0 0 1 2.582 0l7 6A2 2 0 0 1 21 10v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
        </>
      );
    case 'more':
      return (
        <>
          <circle cx="12" cy="12" r="1" />
          <circle cx="19" cy="12" r="1" />
          <circle cx="5" cy="12" r="1" />
        </>
      );
    case 'gear':
      return (
        <>
          <path d="M14 17H5" />
          <path d="M19 7h-9" />
          <circle cx="17" cy="17" r="3" />
          <circle cx="7" cy="7" r="3" />
        </>
      );
    case 'grow':
      return (
        <>
          <path d="M15 3h6v6" />
          <path d="m21 3-7 7" />
          <path d="m3 21 7-7" />
          <path d="M9 21H3v-6" />
        </>
      );
    case 'shrink':
      return (
        <>
          <path d="m14 10 7-7" />
          <path d="M20 10h-6V4" />
          <path d="m3 21 7-7" />
          <path d="M4 14h6v6" />
        </>
      );
    case 'x':
      return (
        <>
          <path d="M18 6 6 18" />
          <path d="m6 6 12 12" />
        </>
      );
    case 'back':
      return (
        <>
          <path d="m12 19-7-7 7-7" />
          <path d="M19 12H5" />
        </>
      );
    case 'pin':
      return (
        <>
          <path d="M12 17v5" />
          <path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z" />
        </>
      );
    case 'right':
      return <path d="m9 18 6-6-6-6" />;
    case 'down':
      return <path d="m6 9 6 6 6-6" />;
    case 'sound':
      return (
        <>
          <path d="M11 4.702a.705.705 0 0 0-1.203-.498L6.413 7.587A1.4 1.4 0 0 1 5.416 8H3a1 1 0 0 0-1 1v6a1 1 0 0 0 1 1h2.416a1.4 1.4 0 0 1 .997.413l3.383 3.384A.705.705 0 0 0 11 19.298z" />
          <path d="M16 9a5 5 0 0 1 0 6" />
          <path d="M19.364 18.364a9 9 0 0 0 0-12.728" />
        </>
      );
    case 'leaf':
      return (
        <>
          <path d="M11 20a10 10 0 0 0 10-10 25.9 25.9 0 0 0-1.04-7.281 1 1 0 0 0-1.755-.325C15.833 5.5 13 5.5 9.8 6.1A7 7 0 0 0 11 20" />
          <path d="M2 21a5 5 0 0 1 2.911-4.544C7.613 15.212 8.351 15.24 11 13" />
        </>
      );
    case 'big':
      return (
        <>
          <rect width="18" height="18" x="3" y="3" rx="2" />
          <path d="M3 12h18" />
        </>
      );
    case 'short':
      return (
        <>
          <rect width="18" height="18" x="3" y="3" rx="2" />
          <path d="M21 9H3" />
          <path d="M21 15H3" />
        </>
      );
    case 'grid':
      return (
        <>
          <rect width="7" height="7" x="3" y="3" rx="1" />
          <rect width="7" height="7" x="14" y="3" rx="1" />
          <rect width="7" height="7" x="14" y="14" rx="1" />
          <rect width="7" height="7" x="3" y="14" rx="1" />
        </>
      );
    case 'search':
      return (
        <>
          <path d="m21 21-4.34-4.34" />
          <circle cx="11" cy="11" r="8" />
        </>
      );
    case 'think':
      return (
        <>
          <path d="M11.017 2.814a1 1 0 0 1 1.966 0l1.051 5.558a2 2 0 0 0 1.594 1.594l5.558 1.051a1 1 0 0 1 0 1.966l-5.558 1.051a2 2 0 0 0-1.594 1.594l-1.051 5.558a1 1 0 0 1-1.966 0l-1.051-5.558a2 2 0 0 0-1.594-1.594l-5.558-1.051a1 1 0 0 1 0-1.966l5.558-1.051a2 2 0 0 0 1.594-1.594z" />
          <path d="M20 2v4" />
          <path d="M22 4h-4" />
          <circle cx="4" cy="20" r="2" />
        </>
      );
    case 'plus':
      return (
        <>
          <path d="M5 12h14" />
          <path d="M12 5v14" />
        </>
      );
    case 'check':
      return <path d="M20 6 9 17l-5-5" />;
    case 'empty':
      return (
        <>
          <polyline points="22 12 16 12 14 15 10 15 8 12 2 12" />
          <path d="M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11" />
        </>
      );
    case 'play':
      return (
        <path d="M5 5a2 2 0 0 1 3.008-1.728l11.997 6.998a2 2 0 0 1 .003 3.458l-12 7A2 2 0 0 1 5 19z" />
      );
  }
}

export function Icon({ name, className }: { name: IconName; className?: string }) {
  return (
    <svg className={className ? `ic ${className}` : 'ic'} viewBox="0 0 24 24" aria-hidden="true">
      <IconGlyph name={name} />
    </svg>
  );
}

export function TaggedLogo({ className }: { className?: string }) {
  return (
    <span className={className ? `fav ${className}` : 'fav'}>
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path
          fill="currentColor"
          fillRule="evenodd"
          d="M10.600 4.200H18a2.800 2.800 0 0 1 2.800 2.800v10a2.800 2.800 0 0 1-2.800 2.800h-7.400c-.8 0-1.500-.3-2-.9l-5-5.600a1.950 1.950 0 0 1 0-2.600l5-5.600c.5-.6 1.200-.9 2-.9zM8.900 14a2 2 0 1 0 0-4 2 2 0 0 0 0 4z"
        />
      </svg>
    </span>
  );
}
