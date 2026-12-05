'use client';
// Client chart: the lodash and moment roots ship every helper and locale to the browser; subpath and
// type-only imports stay small.
import _ from 'lodash'; // expect: frontend-barrel-heavy-import
import moment from 'moment'; // expect: frontend-barrel-heavy-import
import debounce from 'lodash/debounce'; // clean: frontend-barrel-heavy-import
import type { Moment } from 'moment'; // clean: frontend-barrel-heavy-import
import { useState } from 'react';

export function PriceChart({ points }: { points: { at: string; price: number }[] }) {
  const [hovered, setHovered] = useState<Moment | null>(null);
  const onHover = debounce((at: string) => setHovered(moment(at)), 50);
  const sorted = _.sortBy(points, 'at');
  return (
    <ul>
      {sorted.map((point) => (
        <li key={point.at} onMouseEnter={() => onHover(point.at)}>
          {point.price} {hovered?.format('LL')}
        </li>
      ))}
    </ul>
  );
}
