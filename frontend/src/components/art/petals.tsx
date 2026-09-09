import * as React from 'react';

const PETALS = ['🌸', '🌿', '✨', '🍃', '🌼', '⭐️'];

/** A short, cheerful bloom of petals. Mounted only while `active`. */
export function Petals({ active }: { active: boolean }) {
  const seeds = React.useMemo(
    () =>
      Array.from({ length: 18 }, (_, i) => ({
        id: i,
        emoji: PETALS[i % PETALS.length],
        left: Math.random() * 100,
        delay: Math.random() * 0.5,
        duration: 1.9 + Math.random() * 1.3,
        drift: (Math.random() - 0.5) * 120,
        size: 14 + Math.random() * 18,
      })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [active],
  );

  if (!active) return null;

  return (
    <div aria-hidden className="pointer-events-none fixed inset-0 z-50 overflow-hidden">
      {seeds.map((p) => (
        <span
          key={p.id}
          className="absolute -top-8 select-none"
          style={{
            left: `${p.left}%`,
            fontSize: p.size,
            animation: `petal-fall ${p.duration}s cubic-bezier(0.3,0.7,0.4,1) ${p.delay}s forwards`,
            ['--drift' as string]: `${p.drift}px`,
          }}
        >
          {p.emoji}
        </span>
      ))}
      <style>{`
        @keyframes petal-fall {
          0%   { transform: translate(0, -10vh) rotate(0deg);   opacity: 0; }
          12%  { opacity: 1; }
          100% { transform: translate(var(--drift), 105vh) rotate(420deg); opacity: 0; }
        }
      `}</style>
    </div>
  );
}
