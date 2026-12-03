'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Loader2 } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { useApiClient } from '@/lib/api-client';
import { SKILLS, formatXp, skillDef } from '@/lib/game-stats';
import { SkillLevel } from '@/components/skills/ascension-badge';
import type { AccountSkills } from '@/lib/skill-boards';

function rankTone(place: number) {
  if (place === 1) return 'text-yellow-400';
  if (place <= 3) return 'text-crystal-light';
  if (place <= 10) return 'text-crystal';
  return 'text-muted-foreground';
}

const ORDER = new Map(SKILLS.map((s, i) => [s.key, i]));

/** Skills + stats per character (in-game, synced daily) with Dream rank per skill. */
export default function SkillsCard({ src }: { src: string }) {
  const api = useApiClient();
  const [data, setData] = useState<AccountSkills | null>(null);
  const [error, setError] = useState(false);
  const [pick, setPick] = useState(0);

  useEffect(() => {
    let live = true;
    api
      .get(src)
      .then((r) => (r.ok ? r.json() : Promise.reject()))
      .then((j) => live && setData(j))
      .catch(() => live && setError(true));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [src]);

  if (error) return null;
  if (data && data.characters.length === 0) return null; // nothing synced yet

  const char = data?.characters[Math.min(pick, (data?.characters.length ?? 1) - 1)];
  const entries = char
    ? Object.entries(char.skills).sort((a, b) => (ORDER.get(a[0]) ?? 99) - (ORDER.get(b[0]) ?? 99) || a[0].localeCompare(b[0]))
    : [];
  const maxed = entries.filter(([, v]) => v[0] >= 100).length;
  const asc = entries.reduce((s, [, v]) => s + v[2], 0);

  return (
    <Card>
      <CardHeader className="pb-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle className="text-base">📊 Skills</CardTitle>
          {data && data.characters.length > 1 && (
            <div className="flex flex-wrap gap-1">
              {data.characters.map((c, i) => (
                <button
                  key={c.member_id}
                  onClick={() => setPick(i)}
                  className={`rounded-full border px-2.5 py-0.5 text-xs ${i === pick ? 'bg-primary text-primary-foreground border-primary' : 'text-muted-foreground hover:text-foreground'}`}
                >
                  {c.ign}
                </button>
              ))}
            </div>
          )}
        </div>
        {char && (
          <p className="text-xs text-muted-foreground">
            {char.total_level != null && <>Total level {char.total_level.toLocaleString('en-US')} · </>}
            {maxed} at level 100{asc > 0 && <> · {asc} ascensions</>} ·{' '}
            <Link href="/leaderboard?board=skills" className="underline underline-offset-2 hover:text-foreground">
              Skill leaderboards
            </Link>
          </p>
        )}
      </CardHeader>
      <CardContent>
        {!data ? (
          <div className="flex justify-center py-6">
            <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2 lg:grid-cols-3">
            {entries.map(([key, [level, xp, , place, of]]) => {
              const d = skillDef(key);
              return (
                <div key={key} className="flex items-center justify-between gap-2 rounded-md border px-3 py-1.5" title={`${xp.toLocaleString('en-US')} XP`}>
                  <span className="truncate text-sm">
                    {d.emoji} {d.label}
                  </span>
                  <span className="flex shrink-0 items-center gap-2">
                    <span className="text-xs text-muted-foreground">{formatXp(xp)}</span>
                    <SkillLevel level={level} xp={xp} />
                    {place != null && (
                      <span className={`w-10 text-right text-xs font-semibold ${rankTone(place)}`} title={`#${place} of ${of} in the Dream guilds`}>
                        #{place}
                      </span>
                    )}
                  </span>
                </div>
              );
            })}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
