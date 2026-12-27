import { Icon } from '../icons';

export type NextTagColor =
  | 'grey'
  | 'blue'
  | 'red'
  | 'yellow'
  | 'green'
  | 'pink'
  | 'purple'
  | 'cyan'
  | 'orange';

export interface TagProps {
  name: string;
  color?: NextTagColor;
  size?: 'sm' | 'md' | 'lg';
  emoji?: string;
  negated?: boolean;
  onClick?: () => void;
  onRemove?: () => void;
}

/**
 * Cut-end tag chip with punched hole in three sizes (`tags-bknm`).
 * Pure data component: tag names are rendered strictly as plain text.
 */
export function Tag({
  name,
  color = 'grey',
  size = 'md',
  emoji,
  negated = false,
  onClick,
  onRemove,
}: TagProps) {
  const cls = [
    'tg',
    `c-${color}`,
    size === 'sm' ? 'sm' : size === 'lg' ? 'lg' : '',
    negated ? 'not' : '',
  ]
    .filter(Boolean)
    .join(' ');

  const content = (
    <>
      {emoji ? (
        <span className="e" aria-hidden="true">
          {emoji}
        </span>
      ) : null}
      <span>{name}</span>
      {onRemove ? (
        <button
          type="button"
          className="tg-x"
          aria-label={`Remove ${name}`}
          onClick={(e) => {
            e.stopPropagation();
            onRemove();
          }}
        >
          <Icon name="x" />
        </button>
      ) : null}
    </>
  );

  if (onClick && !onRemove) {
    return (
      <button type="button" className={cls} data-part="tag" data-n={name} onClick={onClick}>
        {content}
      </button>
    );
  }
  return (
    <span className={cls} data-part="tag" data-n={name}>
      {content}
    </span>
  );
}
