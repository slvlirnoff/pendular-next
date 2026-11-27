import { chf, duration } from '@web/lib/format.js';
import { Rich, useI18n } from '../i18n/index.js';
import { wayName } from '../lib/names.js';
import type { Answer } from '../lib/verdict.js';

/** What the page says first: the cheapest way in one line, then what it means in a few sentences. */
export function AnswerBlock({ answer: a }: { answer: Answer }) {
  const { t, lang } = useI18n();
  const name = wayName(a.option, t, lang);
  const sentences: string[] = [];
  if (a.car) sentences.push(t(`ans.car.${a.car.time}`, { chf: chf(a.car.saving, lang), min: duration(a.car.minutes) }));
  if (a.lastHome === null) sentences.push(t('ans.noReturn'));
  else if (a.lastHome) sentences.push(t('ans.lastHome', { time: a.lastHome }));
  if (a.upgrade) {
    const u = a.upgrade;
    const params = { name: wayName(u.option, t, lang), min: duration(u.minutes), chf: chf(u.chfPerMonth, lang), time: u.until ?? '' };
    sentences.push(t(u.until ? 'ans.upgradeLater' : 'ans.upgrade', params));
  } else if (a.fastest) {
    sentences.push(t('ans.fastest', { name: wayName(a.fastest.option, t, lang), min: duration(a.fastest.minutes), chf: chf(a.fastest.chfPerYear, lang) }));
  }
  return (
    <section className="answer" aria-labelledby="answer-h">
      <p className="answer-eyebrow">{t(`ans.eyebrow.${a.wins}`)}</p>
      <h1 id="answer-h" tabIndex={-1}>
        {t('ans.head', { name, chf: chf(a.group.yearly, lang) })}
      </h1>
      {sentences.length > 0 && (
        <p className="answer-text">
          {sentences.map((s, i) => (
            <span key={i}>
              <Rich text={s} />{' '}
            </span>
          ))}
        </p>
      )}
    </section>
  );
}
