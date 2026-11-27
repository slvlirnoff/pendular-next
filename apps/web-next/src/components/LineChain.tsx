import { Fragment } from 'react';
import type { Leg } from '@pendular/engine/types';
import { LegBadge } from '@web/components/ModeChain.js';

/** The vehicles of a trip in order, as line badges: "E-bike to Lucens › 361 › m2 › m1 via …". */
export function LineChain({ lead, legs, tail }: { lead?: string; legs: Leg[]; tail?: string }) {
  return (
    <span className="chain">
      {lead && <span className="chain-text">{lead}</span>}
      {legs.map((l, i) => (
        <Fragment key={i}>
          {(i > 0 || lead) && (
            <span className="chain-sep" aria-hidden="true">
              ›
            </span>
          )}
          <LegBadge leg={l} />
        </Fragment>
      ))}
      {tail && <span className="chain-text">{tail}</span>}
    </span>
  );
}
