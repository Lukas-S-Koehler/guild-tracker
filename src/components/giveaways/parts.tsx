'use client';

import Link from 'next/link';
import { profilePath } from '@/lib/profile-path';
import type { SiteGiveaway, Who } from '@/lib/giveaway-site';

const MEDALS = ['🥇', '🥈', '🥉'];
export const place = (n: number) => MEDALS[n - 1] ?? `${n}.`;

export function Person({ id, names }: { id: string | null; names: Record<string, Who> }) {
  if (!id) return <span className="text-muted-foreground italic">nobody eligible</span>;
  const w = names[id];
  if (!w?.ign) return <span className="text-muted-foreground">Discord member</span>;
  return (
    <Link href={profilePath(w.ign)} className="font-medium hover:underline">
      {w.ign}
      {w.tag && <span className="ml-1 text-xs text-muted-foreground">[{w.tag}]</span>}
    </Link>
  );
}

export function PrizeList({ g }: { g: SiteGiveaway }) {
  const same = g.prizes.every((p) => p === g.prizes[0]);
  return (
    <div className="space-y-0.5">
      {same ? (
        <div>🎉 <b>{g.prizes[0]}</b>{g.prizes.length > 1 && ` × ${g.prizes.length} winners`}</div>
      ) : (
        g.prizes.map((p, i) => <div key={i}>{place(i + 1)} <b>{p}</b></div>)
      )}
      {g.pot && <div className="text-xs text-muted-foreground">🎰 + {g.pot} rolled over</div>}
      {g.daily_double && <div className="text-xs text-muted-foreground">🎲 Daily Double</div>}
    </div>
  );
}
