import { Fragment } from 'react';
import type { LegMode } from '@pareto/engine/types';
import type { LineRef, TripLeg } from '@pareto/paths/types';
import { linePictogram, modeIcon } from '@web/lib/pictograms.js';
import { isRide } from '../lib/mapdata.js';
import { useI18n, type K } from '../i18n/index.js';

/** A line as SBB draws it where SBB has a pictogram (IR 15, S3…), else a badge of the same shape. */
export function LineBadge({ line }: { line: LineRef }) {
  const pic = line.mode === 'rail' ? linePictogram({ name: line.name, category: line.category }) : null;
  if (pic) return <img className="line-pic" src={`/icons/sbb/${pic}.svg`} alt={line.name} title={line.operator} height={20} />;
  return (
    <span className={line.mode === 'onDemand' ? 'line-badge is-ondemand' : 'line-badge'} title={line.operator}>
      <img src={`/icons/sbb/${modeIcon(line.mode)}.svg`} alt="" width={16} height={16} />
      {line.name || line.mode}
    </span>
  );
}

/** The pictogram of a way of moving without a line: on foot, by bike, by car. */
export function ModeIcon({ mode, size = 24 }: { mode: LegMode; size?: number }) {
  const { t } = useI18n();
  const label = t(`mode.${mode}` as K);
  return <img className="mode-icon" src={`/icons/sbb/${modeIcon(mode)}.svg`} alt={label} title={label} width={size} height={size} />;
}

/** The vehicles of a trip in order. Short walks between two vehicles are left out. */
export function LegChain({ legs }: { legs: TripLeg[] }) {
  const shown = legs.filter((l, i) => isRide(l) || legs.length === 1 || l.mode === 'car' || ((i === 0 || i === legs.length - 1) && l.durationMin >= 4));
  return (
    <span className="chain">
      {shown.map((l, i) => (
        <Fragment key={i}>
          {i > 0 && (
            <span className="chain-sep" aria-hidden="true">
              ›
            </span>
          )}
          {l.line ? <LineBadge line={{ ...l.line, mode: l.mode }} /> : <ModeIcon mode={l.mode} />}
        </Fragment>
      ))}
    </span>
  );
}
