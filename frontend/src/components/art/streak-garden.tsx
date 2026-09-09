import { cn } from '@/lib/utils';

/** Each day of the current streak grows one more sprout. Cap the row at 14. */
const STAGES = ['🌱', '🌿', '🪴', '🌾', '🌻'];

export function StreakGarden({ streak, className }: { streak: number; className?: string }) {
  const shown = Math.min(streak, 14);

  return (
    <div className={cn('flex flex-wrap items-end gap-1', className)}>
      {shown === 0 && (
        <p className="text-sm text-muted-foreground">
          An empty plot, waiting. Your first visit plants the seed.
        </p>
      )}

      {Array.from({ length: shown }, (_, i) => {
        const stage = STAGES[Math.min(STAGES.length - 1, Math.floor((i / Math.max(shown - 1, 1)) * STAGES.length))];
        return (
          <span
            key={i}
            className="animate-sway origin-bottom text-2xl leading-none select-none"
            style={{ animationDelay: `${i * 0.22}s`, animationDuration: `${6 + (i % 3)}s` }}
            title={`Day ${i + 1}`}
          >
            {stage}
          </span>
        );
      })}

      {streak > 14 && (
        <span className="ml-1 self-center text-sm font-bold text-muted-foreground">
          +{streak - 14} more
        </span>
      )}
    </div>
  );
}
