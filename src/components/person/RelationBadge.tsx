import { Fragment } from 'react';
import { ChevronRight, Home, Users } from 'lucide-react';
import type { GraphPerson } from '@shared/types';
import type { Relationship } from '../../tree/relationship';

export function RelationBadge({
  relation,
  homePerson,
  peopleById,
  onSelect,
}: {
  relation: Relationship | null;
  homePerson?: GraphPerson;
  peopleById: ReadonlyMap<string, GraphPerson>;
  onSelect: (id: string) => void;
}) {
  if (!homePerson) return null;

  if (relation?.kind === 'self') {
    return (
      <div className="mt-3">
        <span className="inline-flex items-center gap-1.5 rounded-full bg-accent/12 px-2.5 py-1 text-xs font-medium text-accent">
          <Home className="size-3.5 shrink-0" aria-hidden="true" />
          Home person
        </span>
      </div>
    );
  }

  if (!relation) {
    return (
      <div className="mt-3">
        <span className="inline-flex items-center gap-1.5 rounded-full bg-surface-2 px-2.5 py-1 text-xs text-ink-3">
          <Users className="size-3.5 shrink-0" aria-hidden="true" />
          Not related to {homePerson.n}
        </span>
      </div>
    );
  }

  return (
    <div className="mt-3">
      <div className="inline-flex max-w-full flex-wrap items-center gap-x-1.5 gap-y-0.5 rounded-xl bg-accent/10 px-2.5 py-1.5 text-xs text-ink-2">
        <Users className="size-3.5 shrink-0 text-accent" aria-hidden="true" />
        <span className="font-semibold text-ink">{relation.label}</span>
        <span className="text-ink-3">of</span>
        <button
          type="button"
          onClick={() => onSelect(homePerson.id)}
          className="font-medium text-accent hover:underline cursor-pointer"
        >
          {homePerson.n}
        </button>
      </div>
      {relation.steps.length > 2 && (
        <details className="mt-1.5 text-xs text-ink-3">
          <summary className="inline-flex min-h-6 cursor-pointer select-none items-center hover:text-ink-2">
            Show connection ({relation.steps.length - 1} steps)
          </summary>
          <ol className="mt-1.5 flex flex-wrap items-center gap-x-1 gap-y-1 rounded-lg bg-surface-2/60 px-2.5 py-2 text-xs text-ink-2">
            {relation.steps.map((step, index) => {
              const name = peopleById.get(step.personId)?.n ?? 'Unknown';
              const isLast = index === relation.steps.length - 1;
              return (
                <Fragment key={`${step.personId}-${index}`}>
                  <li className="inline-flex items-center gap-1">
                    {isLast ? (
                      <span className="font-medium text-ink">{name}</span>
                    ) : (
                      <button
                        type="button"
                        onClick={() => onSelect(step.personId)}
                        className="hover:text-accent hover:underline cursor-pointer"
                      >
                        {name}
                      </button>
                    )}
                    {!isLast && <ChevronRight className="size-3 shrink-0 text-ink-3" aria-hidden="true" />}
                  </li>
                </Fragment>
              );
            })}
          </ol>
        </details>
      )}
    </div>
  );
}
