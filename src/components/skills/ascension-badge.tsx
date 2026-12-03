import { ascensionOf, ascensionProgress } from '@/lib/game-stats';

const star = (cx: number, cy: number, r: number) => {
  const pts = Array.from({ length: 10 }, (_, i) => {
    const a = (Math.PI / 5) * i - Math.PI / 2;
    const rr = i % 2 === 0 ? r : r * 0.45;
    return `${(cx + rr * Math.cos(a)).toFixed(2)},${(cy + rr * Math.sin(a)).toFixed(2)}`;
  });
  return <polygon points={pts.join(' ')} />;
};

/** In-game style ascension mark: three orange stars shrinking down a diagonal, then the ascension. */
export function AscensionBadge({ level, xp, className = '' }: { level: number; xp: number; className?: string }) {
  const asc = ascensionOf(xp, level);
  if (asc <= 0) return null;
  return (
    <span
      className={`inline-flex items-center gap-0.5 align-middle text-orange-400 font-semibold ${className}`}
      title={`Ascension ${asc} · ${(ascensionProgress(xp) * 100).toFixed(0)}% to ${asc + 1}`}
    >
      <svg viewBox="0 0 16 16" className="h-4 w-4 fill-orange-400" aria-hidden>
        {star(5.5, 5.5, 5)}
        {star(11.2, 10, 3)}
        {star(14, 14, 1.9)}
      </svg>
      <span className="text-sm">{asc}</span>
    </span>
  );
}

/** "Lv 87" below 100, ascension badge from 100. */
export function SkillLevel({ level, xp }: { level: number; xp: number }) {
  return ascensionOf(xp, level) > 0 ? <AscensionBadge level={level} xp={xp} /> : <span className="font-mono text-sm">Lv {level}</span>;
}
