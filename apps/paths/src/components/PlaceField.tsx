import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import type { LatLon } from '@pareto/engine/types';
import type { PathsPlace } from '@pareto/paths/types';
import { searchPlaces } from '../lib/api.js';
import { placeDetail, placeIcon, placeName } from '../lib/places.js';
import { forget, recents } from '../lib/recent.js';
import { samePlace } from '../lib/url.js';
import { useI18n } from '../i18n/index.js';
import { Close, Locate } from './Icons.js';

type Item = { kind: 'me' } | { kind: 'place'; place: PathsPlace; recent: boolean };
export type ChoiceSource = 'search' | 'recent';

interface Props {
  label: string;
  placeholder: string;
  value: PathsPlace | null;
  onChange: (p: PathsPlace | null, source: ChoiceSource) => void;
  /** Asks the browser where the traveller is; absent where that cannot be asked. */
  onLocate?: () => void;
  /** A place not worth offering again: the other end of the trip. */
  exclude?: PathsPlace | null;
  /** The centre of the map: among places of the same name, the nearest comes first. */
  near: () => LatLon | null;
  /** What stands before the text: the magnifier, or the mark of an end of the trip. */
  lead: ReactNode;
  /** The label is shown (the two ends of a trip) or only read out (the search box). */
  showLabel?: boolean;
  autoFocus?: boolean;
  /** The field took or lost the focus: the page makes room for its list. */
  onFocusChange?: (focused: boolean) => void;
}

/**
 * A place, searched as it is typed: stops, addresses and places. With nothing typed, the list
 * offers the traveller's position and the places chosen lately. The place chosen stays until
 * another is: typing does not undo it, leaving the field puts its name back.
 */
export function PlaceField(props: Props) {
  const { t, lang } = useI18n();
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const shown = props.value ? placeName(props.value, t) : '';
  const [text, setText] = useState(shown);
  const [hits, setHits] = useState<PathsPlace[]>([]);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [searched, setSearched] = useState(false);
  const [recent, setRecent] = useState<PathsPlace[]>([]);
  const abort = useRef<AbortController | null>(null);

  // What the field falls back to, read when it loses the focus: by then the place may have changed.
  const fallback = useRef(shown);
  fallback.current = shown;
  useEffect(() => setText(shown), [shown]);
  useEffect(() => {
    if (props.autoFocus) input.current?.focus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const q = text.trim();
  const typing = q.length >= 2 && q !== shown;
  useEffect(() => {
    if (!open || !typing) return;
    const timer = setTimeout(() => {
      abort.current?.abort();
      const ctl = (abort.current = new AbortController());
      searchPlaces(q, lang, props.near(), ctl.signal)
        .then((r) => {
          setHits(r);
          setActive(0);
          setSearched(true);
        })
        .catch(() => undefined);
    }, 160);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q, open, typing, lang]);

  const items: Item[] = typing
    ? hits.map((place) => ({ kind: 'place' as const, place, recent: false }))
    : [...(props.onLocate ? [{ kind: 'me' as const }] : []), ...recent.map((place) => ({ kind: 'place' as const, place, recent: true }))];
  const showList = open && (typing ? hits.length > 0 || searched : items.length > 0);

  const close = () => {
    setOpen(false);
    input.current?.blur();
  };
  const choose = (item: Item) => {
    if (item.kind === 'me') props.onLocate?.();
    else {
      setText(placeName(item.place, t));
      props.onChange(item.place, item.recent ? 'recent' : 'search');
    }
    close();
  };

  return (
    <div className="field">
      <label htmlFor={id} className={props.showLabel ? 'field-label' : 'sr-only'}>
        {props.label}
      </label>
      <div className="field-box">
        <span className="field-lead" aria-hidden="true">
          {props.lead}
        </span>
        <input
          ref={input}
          id={id}
          role="combobox"
          aria-expanded={showList}
          aria-controls={`${id}-list`}
          aria-autocomplete="list"
          aria-activedescendant={showList && items[active] ? `${id}-o${active}` : undefined}
          autoComplete="off"
          autoCapitalize="off"
          spellCheck={false}
          enterKeyHint="search"
          placeholder={props.placeholder}
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            setOpen(true);
            setSearched(false);
            setActive(0);
          }}
          onFocus={(e) => {
            setRecent(recents().filter((r) => !props.exclude || !samePlace(r, props.exclude)));
            setOpen(true);
            setActive(0);
            e.currentTarget.select();
            props.onFocusChange?.(true);
          }}
          onBlur={() => {
            // After a touch on the list has had its turn.
            setTimeout(() => {
              setOpen(false);
              setText(fallback.current);
            }, 120);
            props.onFocusChange?.(false);
          }}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') {
              e.preventDefault();
              setOpen(true);
              setActive((a) => Math.max(0, Math.min(a + 1, items.length - 1)));
            } else if (e.key === 'ArrowUp') {
              e.preventDefault();
              setActive((a) => Math.max(a - 1, 0));
            } else if (e.key === 'Enter' && showList && items[active]) {
              e.preventDefault();
              choose(items[active]!);
            } else if (e.key === 'Escape') {
              e.preventDefault();
              setText(shown);
              close();
            }
          }}
        />
        {(text || props.value) && (
          <button
            type="button"
            className="field-clear"
            aria-label={t('p.search.clear')}
            title={t('p.search.clear')}
            // The field keeps the focus: one touch empties it, ready for another place.
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              setText('');
              setHits([]);
              setSearched(false);
              if (props.value) props.onChange(null, 'search');
              input.current?.focus();
            }}
          >
            <Close />
          </button>
        )}
      </div>
      <div className="sr-only" role="status">
        {showList && typing ? (hits.length > 0 ? t('p.search.found', { n: hits.length }) : t('p.search.none')) : ''}
      </div>
      <ul id={`${id}-list`} role="listbox" aria-label={props.label} className="field-list" hidden={!showList}>
        {showList && typing && hits.length === 0 && (
          <li role="presentation" className="field-empty">
            {t('p.search.none')}
          </li>
        )}
        {showList &&
          items.map((item, i) => (
            <li
              key={item.kind === 'me' ? 'me' : `${item.place.lat},${item.place.lon},${item.place.name}`}
              id={`${id}-o${i}`}
              role="option"
              aria-selected={i === active}
              className={i === active ? 'is-active' : undefined}
              onMouseDown={(e) => {
                e.preventDefault();
                choose(item);
              }}
              onMouseEnter={() => setActive(i)}
            >
              {item.kind === 'me' ? (
                <>
                  <span className="field-icon is-accent">
                    <Locate />
                  </span>
                  <span className="field-name">{t('p.search.locate')}</span>
                </>
              ) : (
                <>
                  <img className="field-icon" src={`/icons/sbb/${placeIcon(item.place)}.svg`} alt="" width={20} height={20} />
                  <span className="field-name">
                    {placeName(item.place, t)}
                    <small>{placeDetail(item.place, t)}</small>
                  </span>
                </>
              )}
            </li>
          ))}
        {showList && !typing && recent.length > 0 && (
          <li role="presentation" className="field-foot">
            <button
              type="button"
              className="link-button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                forget();
                setRecent([]);
              }}
            >
              {t('p.search.forget')}
            </button>
          </li>
        )}
      </ul>
    </div>
  );
}
