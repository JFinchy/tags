import { useSiteIcon } from './use-site-icon';

/** A site's icon, or `letter` when Chrome has none. The box is the same size either way. */
export function SiteIcon({ url, letter }: { url: string; letter: string }) {
  const { tone, img } = useSiteIcon(url);
  const { key, ...picture } = img ?? {};
  return (
    <span className="relative size-8 shrink-0" aria-hidden="true">
      {tone ? null : (
        <span className="grid size-full place-items-center rounded-lg bg-base-300 text-sm font-bold">
          {letter}
        </span>
      )}
      {img ? (
        // Drawn 1:1 on a plate that the mark shows against on either theme.
        <img
          key={key}
          {...picture}
          alt=""
          width={32}
          height={32}
          loading="lazy"
          className={`absolute inset-0 size-8 rounded object-contain ${
            tone ? (tone === 'white' ? 'bg-neutral-800' : 'bg-white') : 'opacity-0'
          }`}
        />
      ) : null}
    </span>
  );
}
