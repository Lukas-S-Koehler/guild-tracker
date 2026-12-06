'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dice5, Gift, Loader2, Trophy } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { Person, PrizeList, place } from '@/components/giveaways/parts';
import type { SiteGiveaway, Who } from '@/lib/giveaway-site';

interface ListData {
  live: SiteGiveaway[];
  ended: SiteGiveaway[];
  top: Array<{ discord_id: string; wins: number; doubles: number; rollovers: number; last: string }>;
  names: Record<string, Who>;
  total: number;
}

const DISCORD_SERVER = '1444748650923163802';
const day = (iso: string) => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
const when = (iso: string) => new Date(iso).toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

const STATUS: Record<string, string> = { pending: 'not claimed', claimed: 'claimed', sent: 'sent', done: 'received', rolled_over: '🎰 rolled over' };

export default function GiveawaysPage() {
  const { user, loading } = useAuth();
  const [data, setData] = useState<ListData | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    document.title = 'Giveaways · Dream Guilds';
    if (!user) return;
    fetch('/api/giveaways', { cache: 'no-store' })
      .then(async (r) => {
        const j = await r.json().catch(() => ({}));
        if (!r.ok) setError(j.error ?? 'Failed to load');
        else setData(j);
      })
      .catch(() => setError('Failed to load'));
  }, [user]);

  if (loading) return <Loader2 className="h-6 w-6 animate-spin mx-auto mt-16" />;
  if (!user) {
    return (
      <div className="max-w-xl mx-auto py-16 text-center space-y-3">
        <p>Giveaway history is for Dream Guilds members. The giveaways themselves run in Discord.</p>
        <Link href="/login?next=/giveaways"><Button>Sign in</Button></Link>
      </div>
    );
  }
  if (error) return <p className="text-center text-destructive mt-16">{error}</p>;
  if (!data) return <Loader2 className="h-6 w-6 animate-spin mx-auto mt-16" />;

  return (
    <div className="max-w-5xl mx-auto space-y-6">
      <div>
        <h1 className="text-2xl font-bold flex items-center gap-2"><Gift className="h-6 w-6 text-crystal" /> Giveaways</h1>
        <p className="text-sm text-muted-foreground">
          Giveaways run in Discord: press 🎉 Enter on the card in #giveaway. This page is the history and the fair-draw check.
        </p>
      </div>

      {data.live.length > 0 && (
        <div className="grid gap-3 sm:grid-cols-2">
          {data.live.map((g) => (
            <Card key={g.id} className="border-amber-500/40">
              <CardHeader className="pb-2">
                <CardTitle className="text-base">{g.title}</CardTitle>
                <CardDescription>
                  {g.status === 'scheduled' ? 'Scheduled' : g.status === 'drawing' ? 'Drawing…' : `Ends ${when(g.ends_at)}`} · {g.entrant_count} entered
                  {g.host_name && ` · hosted by ${g.host_name}`}{g.donor_name && ` · prize from ${g.donor_name}`}
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-2 text-sm">
                <PrizeList g={g} />
                {g.message_id && (
                  <a href={`https://discord.com/channels/${DISCORD_SERVER}/${g.channel_id}/${g.message_id}`} target="_blank" rel="noreferrer">
                    <Button size="sm" className="mt-1">🎉 Enter in Discord</Button>
                  </a>
                )}
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-[1fr_280px]">
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-base">Recent winners</CardTitle>
            <CardDescription>{data.total} giveaways drawn so far</CardDescription>
          </CardHeader>
          <CardContent className="divide-y divide-border/60">
            {data.ended.length === 0 && <p className="text-sm text-muted-foreground py-2">No giveaways drawn yet.</p>}
            {data.ended.map((g) => (
              <div key={g.id} className="py-3 flex flex-col sm:flex-row sm:items-start gap-2">
                <div className="sm:w-48 shrink-0">
                  <Link href={`/giveaways/${g.short}`} className="font-medium hover:underline">{g.title}</Link>
                  <div className="text-xs text-muted-foreground">{g.drawn_at && day(g.drawn_at)} · {g.entrant_count} entered</div>
                </div>
                <div className="flex-1 space-y-1 text-sm">
                  {g.winners.map((w) => (
                    <div key={w.place} className="flex flex-wrap items-center gap-x-2">
                      <span>{place(w.place)}</span>
                      <span className="text-muted-foreground">{w.prize}</span>
                      <Person id={w.discord_id} names={data.names} />
                      {w.dd?.roll && (
                        <Badge variant="outline" className={w.dd.hit ? 'border-amber-500 text-amber-500' : ''}>
                          <Dice5 className="h-3 w-3 mr-1" />{w.dd.pick}→{w.dd.roll}{w.dd.hit ? ' double' : ''}
                        </Badge>
                      )}
                      {w.discord_id && <span className="text-xs text-muted-foreground">{STATUS[w.status]}</span>}
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </CardContent>
        </Card>

        <Card className="h-fit">
          <CardHeader className="pb-2">
            <CardTitle className="text-base flex items-center gap-2"><Trophy className="h-4 w-4 text-amber-500" /> Luckiest members</CardTitle>
          </CardHeader>
          <CardContent className="space-y-1.5 text-sm">
            {data.top.length === 0 && <p className="text-muted-foreground">Nobody yet.</p>}
            {data.top.map((t, i) => (
              <div key={t.discord_id} className="flex items-center gap-2">
                <span className="w-5 text-right tabular-nums text-muted-foreground">{i + 1}</span>
                <span className="flex-1 truncate"><Person id={t.discord_id} names={data.names} /></span>
                <span className="tabular-nums font-medium">{t.wins}</span>
                {t.doubles > 0 && <span title="Daily Double hits">🎲{t.doubles}</span>}
                {t.rollovers > 0 && <span title="Prizes rolled over">🎰{t.rollovers}</span>}
              </div>
            ))}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
