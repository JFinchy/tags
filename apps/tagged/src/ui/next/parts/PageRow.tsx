import { Icon } from '../icons';
import { type NextTagColor, Tag } from './Tag';

export interface PageRowBadges {
  pinned?: boolean;
  sound?: boolean;
  sleeping?: boolean;
  duplicate?: boolean;
  reading?: 'unread' | 'done';
  saved?: boolean;
  workspace?: { name: string; color?: NextTagColor };
}

export interface PageRowData {
  id: string;
  title: string;
  site: string;
  detail?: string;
  note?: string;
  tags: Array<{ name: string; color?: NextTagColor; emoji?: string }>;
  age?: string;
  late?: boolean;
  faviconUrl?: string;
  badges?: PageRowBadges;
}

export interface PageRowProps {
  item: PageRowData;
  layout?: 'short' | 'big' | 'grid';
  highlighted?: boolean;
  selected?: boolean;
  picking?: boolean;
  onSelect?: (selected: boolean) => void;
  onOpen?: () => void;
  onMore?: () => void;
}

/**
 * Page row in one-line (`short`), detailed (`big`), or card (`grid`) layout (`tags-bknm`).
 * Site icon turns into a checkbox on hover/selection. Pure data component (no Chrome APIs).
 */
export function PageRow({
  item,
  layout = 'short',
  highlighted = false,
  selected = false,
  picking = false,
  onSelect,
  onOpen,
  onMore,
}: PageRowProps) {
  const b = item.badges;
  const cls = [
    'row',
    layout === 'big' ? 'big' : '',
    highlighted ? 'on' : '',
    selected ? 'picked' : '',
    picking ? 'picking' : '',
  ]
    .filter(Boolean)
    .join(' ');
  const fallback = (item.site.trim()[0] ?? '?').toUpperCase();

  return (
    <li
      className={cls}
      data-part="row"
      data-tab={item.id}
      data-on={highlighted ? '' : undefined}
      data-selected={selected ? 'true' : 'false'}
      tabIndex={-1}
      onClick={() => onOpen?.()}
      onKeyDown={(e) => {
        if (e.target === e.currentTarget && e.key === 'Enter') onOpen?.();
      }}
    >
      <div className="lead">
        <span
          className={item.faviconUrl ? 'fav' : 'fav letter'}
          data-part="row-icon"
          aria-hidden="true"
        >
          {item.faviconUrl ? <img src={item.faviconUrl} alt="" /> : fallback}
        </span>
        {onSelect ? (
          <input
            type="checkbox"
            className="cb"
            data-part="row-check"
            checked={selected}
            aria-label={`Select ${item.title}`}
            onClick={(e) => e.stopPropagation()}
            onChange={(e) => onSelect(e.target.checked)}
          />
        ) : null}
      </div>

      <div className="what">
        <b data-part="row-title" dir="auto">
          {b?.pinned ? <Icon name="pin" /> : null}
          {b?.sound ? <Icon name="sound" /> : null}
          {b?.sleeping ? <Icon name="leaf" /> : null}
          <span className="t">{item.title}</span>
        </b>
        {item.detail ? (
          <small data-part="row-detail" dir="auto">
            {item.detail}
          </small>
        ) : null}
        {layout !== 'short' && item.note ? (
          <span className="note-text" data-part="row-note" dir="auto">
            {item.note}
          </span>
        ) : null}
      </div>

      {b?.duplicate ? (
        <span className="badge" data-part="badge">
          Duplicate
        </span>
      ) : null}
      {b?.saved ? (
        <span className="badge" data-part="badge">
          Saved
        </span>
      ) : null}
      {b?.reading === 'unread' ? (
        <span className="badge" data-part="badge">
          To read
        </span>
      ) : null}
      {b?.reading === 'done' ? (
        <span className="badge" data-part="badge">
          Read
        </span>
      ) : null}
      {b?.workspace ? (
        <span className={`badge fill c-${b.workspace.color ?? 'grey'}`} data-part="badge">
          {b.workspace.name}
        </span>
      ) : null}

      {item.tags.length > 0 ? (
        <div className="tags" data-part="row-tags">
          {item.tags.map((tag) => (
            <Tag key={tag.name} name={tag.name} color={tag.color} emoji={tag.emoji} size="sm" />
          ))}
        </div>
      ) : null}

      {item.age ? (
        <span className={item.late ? 'meta late' : 'meta'} data-part="row-age">
          {item.age}
        </span>
      ) : null}

      {onMore ? (
        <button
          type="button"
          className="icon"
          data-part="row-more"
          aria-label={`More actions for ${item.title}`}
          onClick={(e) => {
            e.stopPropagation();
            onMore();
          }}
        >
          <Icon name="more" />
        </button>
      ) : null}
    </li>
  );
}
