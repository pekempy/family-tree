import { ArrowDown, ArrowUp } from 'lucide-react';
import type { LineageSide } from '../../tree/lineage';

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

function Side({ side, up }: { side: LineageSide; up: boolean }) {
  const Icon = up ? ArrowUp : ArrowDown;
  const where = up ? 'above' : 'below';
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full bg-surface-2 px-2.5 py-1 text-xs text-ink-2">
      <Icon className="size-3.5 shrink-0 text-ink-3" aria-hidden="true" />
      {side.generations === 0
        ? <span>{up ? 'No ancestors recorded' : 'No descendants recorded'}</span>
        : <span><span className="font-medium tabular-nums text-ink">{plural(side.generations, 'generation', 'generations')}</span> {where}<span className="text-ink-3"> · {plural(side.people, 'person', 'people')}</span></span>}
    </span>
  );
}

/** How many generations of recorded family sit above and below this person. */
export function LineageSummary({ above, below }: { above: LineageSide; below: LineageSide }) {
  return (
    <div role="group" aria-label="Generations above and below" className="mt-3 flex flex-wrap gap-2">
      <Side side={above} up />
      <Side side={below} up={false} />
    </div>
  );
}
