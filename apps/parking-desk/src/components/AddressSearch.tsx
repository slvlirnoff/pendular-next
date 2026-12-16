/**
 * An address field that searches as it is typed and offers matching Swiss addresses; picking one
 * gives its point. Arrow keys move in the list, Enter picks, Escape closes.
 */
import { useEffect, useId, useRef, useState } from 'react';
import { useI18n } from '@pareto/parking-ui';
import { searchAddress, type AddressHit } from '../lib/geosearch.js';

interface Props {
  label: string;
  /** The address as it stands (from the file, or the car park). */
  value: string;
  onPick(hit: AddressHit): void;
  /** Typing changes the text too (car park form); without it the text is only a query. */
  onText?(text: string): void;
  search?: typeof searchAddress;
  autoFocus?: boolean;
}

/**
 * Sim run 3 (Claire, "Avenue de Gratta-Paille 23"): the house number typed (1 to 3 digits, an
 * optional letter; a 4-digit postcode is not one), when no address offered has it. The register
 * then offers other numbers of the street: none is pre-selected, and the desk is told.
 */
export function missingNumber(query: string, hits: readonly { label: string; kind: string }[]): string | null {
  const street = query.split(',')[0] ?? '';
  const m = /(?:^|\s)(\d{1,3}[a-z]?)(?=\s|$)/i.exec(street.trim());
  if (!m) return null;
  const n = m[1]!.toLowerCase();
  const has = hits.some((h) => h.kind === 'address' && new RegExp(`(?:^|\\s)${n}(?:\\s|$)`, 'i').test((h.label.split(',')[0] ?? '').trim()));
  return has ? null : m[1]!;
}

export function AddressSearch({ label, value, onPick, onText, search = searchAddress, autoFocus }: Props) {
  const { t } = useI18n();
  const id = useId();
  const [text, setText] = useState(value);
  const [hits, setHits] = useState<AddressHit[]>([]);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [state, setState] = useState<'idle' | 'busy' | 'done' | 'offline'>('idle');
  const [picked, setPicked] = useState(value);
  const abort = useRef<AbortController | null>(null);
  useEffect(() => setText(value), [value]);

  const q = text.trim();
  const typing = open && q.length >= 3 && q !== picked;
  useEffect(() => {
    if (!typing) return;
    const timer = setTimeout(() => {
      abort.current?.abort();
      const ctl = (abort.current = new AbortController());
      setState('busy');
      search(q, ctl.signal)
        .then((r) => {
          setHits(r);
          // Nothing pre-selected when the typed number is not among them (Enter would pick another house).
          setActive(missingNumber(q, r) ? -1 : 0);
          setState('done');
        })
        .catch((e: unknown) => {
          if ((e as { name?: string })?.name !== 'AbortError') setState('offline');
        });
    }, 200);
    return () => clearTimeout(timer);
  }, [q, typing, search]);

  const choose = (h: AddressHit) => {
    setText(h.label);
    setPicked(h.label);
    setOpen(false);
    setHits([]);
    onPick(h);
  };
  const showList = typing && (state === 'done' || state === 'offline');
  const missing = showList && state === 'done' && hits.length ? missingNumber(q, hits) : null;

  return (
    <div className="dk-field dk-addr">
      <label className="pd-k" htmlFor={id}>
        {label}
      </label>
      <input
        id={id}
        className="dk-input"
        role="combobox"
        aria-expanded={showList}
        aria-controls={`${id}-list`}
        aria-label={label}
        aria-autocomplete="list"
        aria-activedescendant={showList && hits[active] ? `${id}-o${active}` : undefined}
        autoComplete="off"
        spellCheck={false}
        autoFocus={autoFocus}
        placeholder={t('d.addr.placeholder')}
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          setOpen(true);
          onText?.(e.target.value);
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') setOpen(false);
          if (!showList || !hits.length) return;
          if (e.key === 'ArrowDown') {
            e.preventDefault();
            setActive((a) => (a + 1 + hits.length) % hits.length);
          } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            setActive((a) => (a <= 0 ? hits.length - 1 : a - 1));
          } else if (e.key === 'Enter') {
            e.preventDefault();
            if (hits[active]) choose(hits[active]!);
          }
        }}
      />
      {showList ? (
        <ul id={`${id}-list`} role="listbox" className="dk-addr-list" aria-label={label}>
          {state === 'offline' ? (
            <li className="dk-addr-note">{t('d.addr.offline')}</li>
          ) : hits.length === 0 ? (
            <li className="dk-addr-note">{t('d.addr.none')}</li>
          ) : (
            <>
            {missing ? (
              <li className="dk-addr-note" data-testid="addr-no-number">
                {t('d.s3.noNumber', { number: missing })}
              </li>
            ) : null}
            {hits.map((h, i) => (
              <li
                key={h.label}
                id={`${id}-o${i}`}
                role="option"
                aria-selected={i === active}
                className={i === active ? 'on' : undefined}
                onMouseDown={(e) => {
                  e.preventDefault();
                  choose(h);
                }}
                onMouseEnter={() => setActive(i)}
              >
                <span>{h.label}</span>
                {h.kind !== 'address' ? <span className="pd-k">{t(`d.addr.kind.${h.kind}`)}</span> : null}
              </li>
            ))}
            </>
          )}
        </ul>
      ) : null}
    </div>
  );
}
