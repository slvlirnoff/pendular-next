import { useEffect, useId, useRef, useState } from 'react';
import { searchPlaces, type Place } from '../lib/api.js';
import { useWords } from '../i18n/index.js';

const ICON: Record<Place['kind'], string> = { stop: 'train-station-small', address: 'house-small', place: 'location-pin-small', point: 'location-pin-small' };

/** The site, searched as it is typed: addresses, places and stops (the search of Paths). */
export function SiteField({ value, onChange, autoFocus }: { value: Place | null; onChange: (p: Place | null) => void; autoFocus?: boolean }) {
  const { t, lang } = useWords();
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const shown = value?.name ?? '';
  const [text, setText] = useState(shown);
  const [hits, setHits] = useState<Place[]>([]);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [searched, setSearched] = useState(false);
  const abort = useRef<AbortController | null>(null);
  const fallback = useRef(shown);
  fallback.current = shown;
  useEffect(() => setText(shown), [shown]);
  useEffect(() => {
    if (autoFocus) input.current?.focus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const q = text.trim();
  const typing = q.length >= 2 && q !== shown;
  useEffect(() => {
    if (!open || !typing) return;
    const timer = setTimeout(() => {
      abort.current?.abort();
      const ctl = (abort.current = new AbortController());
      searchPlaces(q, lang, ctl.signal)
        .then((r) => {
          setHits(r);
          setActive(0);
          setSearched(true);
        })
        .catch(() => undefined);
    }, 160);
    return () => clearTimeout(timer);
  }, [q, open, typing, lang]);

  const showList = open && typing && (hits.length > 0 || searched);
  const choose = (p: Place): void => {
    setText(p.name);
    onChange(p);
    setOpen(false);
    input.current?.blur();
  };

  return (
    <div className="field">
      <label htmlFor={id} className="lab">
        {t('site')}
      </label>
      <div className="field-box">
        <input
          ref={input}
          id={id}
          role="combobox"
          aria-expanded={showList}
          aria-controls={`${id}-list`}
          aria-autocomplete="list"
          aria-activedescendant={showList && hits[active] ? `${id}-o${active}` : undefined}
          autoComplete="off"
          autoCapitalize="off"
          spellCheck={false}
          enterKeyHint="search"
          placeholder={t('site.placeholder')}
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            setOpen(true);
            setSearched(false);
          }}
          onFocus={(e) => {
            setOpen(true);
            e.currentTarget.select();
          }}
          onBlur={() => {
            // After a touch on the list has had its turn.
            setTimeout(() => {
              setOpen(false);
              setText(fallback.current);
            }, 120);
          }}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') {
              e.preventDefault();
              setOpen(true);
              setActive((a) => Math.max(0, Math.min(a + 1, hits.length - 1)));
            } else if (e.key === 'ArrowUp') {
              e.preventDefault();
              setActive((a) => Math.max(a - 1, 0));
            } else if (e.key === 'Enter' && showList && hits[active]) {
              e.preventDefault();
              choose(hits[active]!);
            } else if (e.key === 'Escape' && open) {
              e.preventDefault();
              setText(shown);
              setOpen(false);
            }
          }}
        />
        {(text || value) && (
          <button
            type="button"
            className="field-clear"
            aria-label={t('site.clear')}
            title={t('site.clear')}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              setText('');
              setHits([]);
              setSearched(false);
              if (value) onChange(null);
              input.current?.focus();
            }}
          >
            ×
          </button>
        )}
      </div>
      <ul id={`${id}-list`} role="listbox" aria-label={t('site')} className="field-list" hidden={!showList}>
        {showList && hits.length === 0 && (
          <li role="presentation" className="field-empty">
            {t('site.none')}
          </li>
        )}
        {showList &&
          hits.map((p, i) => (
            <li
              key={`${p.lat},${p.lon},${p.name}`}
              id={`${id}-o${i}`}
              role="option"
              aria-selected={i === active}
              className={i === active ? 'is-active' : undefined}
              onMouseDown={(e) => {
                e.preventDefault();
                choose(p);
              }}
              onMouseEnter={() => setActive(i)}
            >
              <img src={`/icons/sbb/${ICON[p.kind]}.svg`} alt="" width={20} height={20} />
              <span className="field-name">
                {p.name}
                <small>{[t(`kind.${p.kind}`), p.detail].filter(Boolean).join(' · ')}</small>
              </span>
            </li>
          ))}
      </ul>
    </div>
  );
}
