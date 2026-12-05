'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { Loader2 } from 'lucide-react';
import { useApiClient } from '@/lib/api-client';
import { Person, PrizeList, place } from '@/components/giveaways/parts';
import type { SiteGiveaway, Who } from '@/lib/giveaway-site';

interface AdminData {
  live: SiteGiveaway[];
  ended: SiteGiveaway[];
  names: Record<string, Who>;
  rules: string;
  default_rules: string;
  pots: Array<{ channel_id: string; pot: string }>;
}

const DISCORD_SERVER = '1444748650923163802';
const STATE: Record<string, string> = {
  pending: '⏳ not claimed', claimed: '✅ claimed', sent: '📦 sent', done: '🤝 received', rolled_over: '🎰 rolled over',
};
const hoursSince = (iso: string | null) => (iso ? (Date.now() - new Date(iso).getTime()) / 3_600_000 : 0);

/** Admin → Discord → Giveaways. Hosting, rerolls and marking prizes sent happen in Discord (⚙️ on the card). */
export default function GiveawaysPanel() {
  const api = useApiClient();
  const [data, setData] = useState<AdminData | null>(null);
  const [rules, setRules] = useState('');
  const [pots, setPots] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const res = await api.get('/api/admin/giveaways');
    const j = await res.json().catch(() => ({}));
    if (!res.ok) return setMsg(j.error ?? 'Failed to load');
    setData(j);
    setRules(j.rules);
    setPots(Object.fromEntries((j.pots as AdminData['pots']).map((p) => [p.channel_id, p.pot])));
  }, [api]);

  useEffect(() => {
    load();
  }, [load]);

  const save = async (body: Record<string, unknown>, ok: string) => {
    setBusy(true);
    const res = await api.post('/api/admin/giveaways', body);
    const j = await res.json().catch(() => ({}));
    setBusy(false);
    setMsg(res.ok ? ok : j.error ?? 'Save failed');
    setTimeout(() => setMsg(null), 4000);
    if (res.ok) load();
  };

  if (!data) return msg ? <p className="text-destructive text-sm">{msg}</p> : <Loader2 className="h-5 w-5 animate-spin" />;

  const needsAction = data.ended.flatMap((g) =>
    g.winners
      .filter((w) => w.discord_id && (w.status === 'pending' || w.status === 'claimed' || w.status === 'sent'))
      .map((w) => ({ g, w }))
  );

  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">
        Giveaways are hosted in Discord by the Leadership role: right-click your own message → Apps → <b>Start giveaway</b>.
        Rerolls, marking prizes sent and ending early are on ⚙️ under each card. Members see the history on <Link href="/giveaways" className="underline">/giveaways</Link>.
      </p>
      {msg && <p className="text-sm">{msg}</p>}

      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-base">Running</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3 text-sm">
          {data.live.length === 0 && <p className="text-muted-foreground">No giveaway running.</p>}
          {data.live.map((g) => (
            <div key={g.id} className="flex flex-col sm:flex-row sm:items-start gap-2 border-b border-border/60 pb-2 last:border-0">
              <div className="sm:w-56">
                <div className="font-medium">{g.title}</div>
                <div className="text-xs text-muted-foreground">
                  {g.status} · ends {new Date(g.ends_at).toLocaleString('en-GB')} · {g.entrant_count} entered · {g.host_name}
                </div>
              </div>
              <div className="flex-1"><PrizeList g={g} /></div>
              {g.message_id && (
                <a className="text-xs underline" href={`https://discord.com/channels/${DISCORD_SERVER}/${g.channel_id}/${g.message_id}`} target="_blank" rel="noreferrer">Open card</a>
              )}
            </div>
          ))}
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-base">Prizes to hand out</CardTitle>
          <CardDescription>Winners whose prize isn't settled yet. Over 24 h = the host can reroll.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-1 text-sm">
          {needsAction.length === 0 && <p className="text-muted-foreground">All settled.</p>}
          {needsAction.map(({ g, w }) => {
            const late = w.status === 'pending' ? hoursSince(g.drawn_at) > 24 : false;
            return (
              <div key={`${g.id}-${w.place}`} className="flex flex-wrap items-center gap-x-2">
                <Link href={`/giveaways/${g.short}`} className="text-muted-foreground hover:underline">{g.title}</Link>
                <span>{place(w.place)}</span>
                <span>{w.prize}</span>
                <Person id={w.discord_id} names={data.names} />
                {w.ign && <span className="text-xs">→ <b>{w.ign}</b></span>}
                <span className={`text-xs ${late ? 'text-destructive' : 'text-muted-foreground'}`}>{STATE[w.status]}{late ? ' · over 24 h' : ''}</span>
              </div>
            );
          })}
        </CardContent>
      </Card>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-base">Rules</CardTitle>
            <CardDescription>Shown by 📜 Rules on every card. One rule per line.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-2">
            <Textarea rows={9} value={rules} onChange={(e) => setRules(e.target.value)} />
            <div className="flex gap-2">
              <Button size="sm" disabled={busy} onClick={() => save({ action: 'rules', text: rules }, 'Rules saved')}>Save rules</Button>
              <Button size="sm" variant="ghost" disabled={busy} onClick={() => setRules(data.default_rules)}>Reset to default</Button>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-base">Rolled-over pot</CardTitle>
            <CardDescription>Added to 1st place of the next giveaway in that channel. Same item adds up (100 + 300 Cooked Sharks).</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            {data.pots.map((p) => (
              <div key={p.channel_id} className="space-y-1">
                <div className="text-xs text-muted-foreground">Channel {p.channel_id}</div>
                <Textarea rows={2} placeholder="empty = no pot" value={pots[p.channel_id] ?? ''} onChange={(e) => setPots({ ...pots, [p.channel_id]: e.target.value })} />
                <Button size="sm" disabled={busy} onClick={() => save({ action: 'pot', channel_id: p.channel_id, text: pots[p.channel_id] ?? '' }, 'Pot saved')}>Save pot</Button>
              </div>
            ))}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
