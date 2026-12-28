import { useState } from 'react';
import { useSiteIcon } from '../../use-site-icon';

interface FavProps {
  site: string;
  url: string;
  /** The icon the open tab shows, when there is one. */
  own?: string;
  part?: string;
}

/** The site's real icon, from Chrome's own store; its first letter when Chrome has none. */
export function Fav({ own, ...rest }: FavProps) {
  const [broken, setBroken] = useState<string>();
  if (!own || broken === own) return <Stored {...rest} />;
  return (
    <span className="fav" data-part={rest.part} aria-hidden="true">
      <img src={own} alt="" onError={() => setBroken(own)} />
    </span>
  );
}

function Stored({ site, url, part }: FavProps) {
  const { tone, img } = useSiteIcon(url);
  const { key, ...picture } = img ?? {};
  return (
    <span className={`fav ${tone ?? 'letter'}`} data-part={part} aria-hidden="true">
      {tone ? null : (site.trim()[0] ?? '?').toUpperCase()}
      {img ? <img key={key} {...picture} alt="" loading="lazy" /> : null}
    </span>
  );
}
