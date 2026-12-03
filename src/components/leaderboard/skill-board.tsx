'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { useApiClient } from '@/lib/api-client';
import { profilePath } from '@/lib/profile-path';
import { getRankEmoji } from '@/lib/utils';
import { SKILLS, TOTAL_BOARDS, formatXp } from '@/lib/game-stats';
import { SkillLevel } from '@/components/skills/ascension-badge';
import { prettyClass } from '@/components/leaderboard/network-boards';

interface Row { id: string; ign: string; class: string | null; guild: string | null; place: number; xp: number; level: number; ascension: number }
interface Resp { rows: Row[]; total: number; classes: string[]; synced_at: string | null }

const OPTIONS: Array<{ value: string; label: string; group: string }> = [
  ...Object.entries(TOTAL_BOARDS).map(([k, v]) => ({ value: k, label: `${v.emoji} ${v.label}`, group: 'Totals' })),
  ...SKILLS.filter((s) => s.kind === 'skill').map((s) => ({ value: s.key, label: `${s.emoji} ${s.label}`, group: 'Skills' })),
  ...SKILLS.filter((s) => s.kind === 'stat').map((s) => ({ value: s.key, label: `${s.emoji} ${s.label}`, group: 'Stats' })),
];
const GROUPS = ['Totals', 'Skills', 'Stats'];

/** /leaderboard → Skills: one board per skill/stat + totals, per character, ranked by XP. */
export function SkillBoard() {
  const api = useApiClient();
  const [board, setBoard] = useState('total');
  const [cls, setCls] = useState('all');
  const [data, setData] = useState<Resp | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    setData(null);
    api
      .get(`/api/leaderboard/skills?board=${encodeURIComponent(board)}&class=${encodeURIComponent(cls)}`)
      .then(async (r) => {
        const j = await r.json();
        if (!live) return;
        if (!r.ok) setError(j.error ?? 'Failed to load');
        else { setError(null); setData(j); }
      })
      .catch(() => live && setError('Failed to load'));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [board, cls]);

  const isTotal = board === 'total';
  const isAsc = board === 'ascensions';
  const skill = SKILLS.find((s) => s.key === board);
  const title = skill ? `${skill.emoji} ${skill.label}` : `${TOTAL_BOARDS[board as keyof typeof TOTAL_BOARDS].emoji} ${TOTAL_BOARDS[board as keyof typeof TOTAL_BOARDS].label}`;
  const desc = skill
    ? `Ranked by XP. Past level 100 the star shows the ascension (+1 per 1M XP).`
    : TOTAL_BOARDS[board as keyof typeof TOTAL_BOARDS].description;

  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1.5">
            <CardTitle>{title}</CardTitle>
            <CardDescription>
              {desc} Per character, Dream guild members only.
              {data?.synced_at && ` Updated ${new Date(data.synced_at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}.`}
            </CardDescription>
          </div>
          <div className="flex flex-wrap gap-2">
            <select aria-label="Skill" className="h-9 rounded-md border bg-background px-3 text-sm" value={board} onChange={(e) => setBoard(e.target.value)}>
              {GROUPS.map((g) => (
                <optgroup key={g} label={g}>
                  {OPTIONS.filter((o) => o.group === g).map((o) => (
                    <option key={o.value} value={o.value}>{o.label}</option>
                  ))}
                </optgroup>
              ))}
            </select>
            <select aria-label="Class" className="h-9 rounded-md border bg-background px-3 text-sm" value={cls} onChange={(e) => setCls(e.target.value)}>
              <option value="all">All classes</option>
              {(data?.classes ?? []).map((c) => (
                <option key={c} value={c}>{prettyClass(c)}</option>
              ))}
            </select>
          </div>
        </div>
      </CardHeader>
      <CardContent>
        {error ? (
          <p className="text-center text-muted-foreground py-8">{error}</p>
        ) : !data ? (
          <div className="flex justify-center py-8">
            <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
          </div>
        ) : data.rows.length === 0 ? (
          <p className="text-center text-muted-foreground py-8">No skill data yet. It syncs once a day.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead>
                <tr className="text-left text-muted-foreground text-sm border-b">
                  <th className="pb-3 w-16">Rank</th>
                  <th className="pb-3">Character</th>
                  <th className="pb-3">Guild</th>
                  <th className="pb-3 text-right">{isTotal || isAsc ? 'Total level' : 'Level'}</th>
                  <th className="pb-3 text-right">{isAsc ? 'Ascensions' : 'XP'}</th>
                </tr>
              </thead>
              <tbody>
                {data.rows.map((r) => (
                  <tr key={r.id} className={`border-b last:border-0 ${r.place <= 3 ? 'bg-muted/30' : ''}`}>
                    <td className="py-3">
                      <span className="text-lg">{getRankEmoji(r.place)}</span>
                    </td>
                    <td className="py-3">
                      <Link href={profilePath(r.ign)} className="font-medium hover:underline underline-offset-4">
                        {r.ign}
                      </Link>
                      {r.class && <span className="ml-1.5 text-xs text-muted-foreground">{prettyClass(r.class)}</span>}
                    </td>
                    <td className="py-3">
                      <span className="font-mono text-sm font-bold text-primary">{r.guild || '-'}</span>
                    </td>
                    <td className="py-3 text-right">
                      {isTotal || isAsc ? <span className="font-mono text-sm">{r.level.toLocaleString('en-US')}</span> : <SkillLevel level={r.level} xp={r.xp} />}
                    </td>
                    <td className="py-3 text-right font-bold text-lg" title={r.xp.toLocaleString('en-US')}>
                      {isAsc ? r.xp.toLocaleString('en-US') : formatXp(r.xp)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {data.total > data.rows.length && <p className="pt-3 text-xs text-muted-foreground">Top {data.rows.length} of {data.total}.</p>}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
