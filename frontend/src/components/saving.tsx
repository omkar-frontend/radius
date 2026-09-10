import { Loader2 } from 'lucide-react';
import { cn } from '@/lib/utils';

/**
 * The quiet "this is in flight" mark.
 *
 * It goes next to the control that was just touched rather than somewhere in a
 * corner: a switch that has not moved yet and a spinner three cards away do
 * not read as the same event. `role="status"` means a screen reader hears it
 * too, since the visual cue is the whole point.
 */
export function Saving({ label = 'Saving…', className }: { label?: string; className?: string }) {
  return (
    <span
      role="status"
      aria-live="polite"
      className={cn(
        'inline-flex items-center gap-1.5 text-xs font-semibold text-muted-foreground',
        className,
      )}
    >
      <Loader2 className="size-3.5 animate-spin" />
      {label}
    </span>
  );
}
