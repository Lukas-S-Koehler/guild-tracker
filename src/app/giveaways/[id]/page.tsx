'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { ArrowLeft, CheckCircle2, Loader2, ShieldCheck, XCircle } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { Person, PrizeList, place } from '@/components/giveaways/parts';
import type { SiteGiveaway, Who } from '@/lib/giveaway-site';

interface Detail {
  giveaway: SiteGiveaway;
  spiel: string | null;
  draw: { round: number | null; url: string | null; randomness?: string; entrants_hash?: string | null; order?: string[] };
  history: Array<{ place: number; discord_id: string; reason: string; by: string; at: string }>;
  names: Record<string, Who>;
}

// ─── Same algorithm as src/lib/giveaway-draw.ts, in the browser (Web Crypto) ───
const enc = new TextEncoder();
const sha = async (s: string) => new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(s)));
const hex = (b: Uint8Array) => Array.from(b).map((x) => x.toString(16).padStart(2, '0')).join('');

async function recompute(ids: string[], randomness: string, giveawayId: string) {
  const sorted = Array.from(new Set(ids)).sort();
  const hash = hex(await sha(sorted.join(',')));
  const seed = hex(await sha(`${randomness}:${giveawayId}`));
  let counter = 0;
  let buf = new Uint8Array(0);
  let pos = 0;
  const next32 = async () => {
    if (pos + 4 > buf.length) {
      buf = await sha(`${seed}:${counter++}`);
      pos = 0;
    }
    const v = ((buf[pos]! << 24) >>> 0) + (buf[pos + 1]! << 16) + (buf[pos + 2]! << 8) + buf[pos + 3]!;
    pos += 4;
    return v;
  };
  const uniform = async (n: number) => {
    const limit = Math.floor(0x100000000 / n) * n;
    for (;;) {
      const v = await next32();
      if (v < limit) return v % n;
    }
  };
  const order = sorted.slice();
  for (let i = order.length - 1; i > 0; i--) {
    const j = await uniform(i + 1);
    [order[i], order[j]] = [order[j]!, order[i]!];
  }
  return { hash, order };
}

type Check = { label: string; ok: boolean | null; note?: string };

export default function GiveawayDetailPage() {
  const { id } = useParams<{ id: string }>();
  const { user, loading } = useAuth();
  const [data, setData] = useState<Detail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [checks, setChecks] = useState<Check[] | null>(null);
  const [showAll, setShowAll] = useState(false);

  useEffect(() => {
    if (!user || !id) return;
    fetch(`/api/giveaways/${id}`, { cache: 'no-store' })
      .then(async (r) => {
        const j = await r.json().catch(() => ({}));
        if (!r.ok) setError(j.error ?? 'Failed to load');
        else {
          setData(j);
          document.title = `${j.giveaway.title} · Giveaways`;
        }
      })
      .catch(() => setError('Failed to load'));
  }, [user, id]);

  const verify = async () => {
    if (!data?.draw.randomness || !data.draw.order || !data.draw.url) return;
    const out: Check[] = [];
    setChecks([{ label: 'Checking…', ok: null }]);
    try {
      const beacon = await fetch(data.draw.url).then((r) => r.json());
      out.push({ label: `drand round ${data.draw.round} randomness matches the public beacon`, ok: beacon.randomness === data.draw.randomness });
    } catch {
      out.push({ label: 'Could not reach the drand beacon from your browser', ok: null, note: 'Open the round link to compare by hand.' });
    }
    const r = await recompute(data.draw.order, data.draw.randomness, data.giveaway.id);
    out.push({ label: `Entrant list hash matches the one stored at close (${data.draw.order.length} entrants)`, ok: r.hash === data.draw.entrants_hash });
    out.push({ label: 'Recomputed drawn order is identical', ok: r.order.join(',') === data.draw.order.join(',') });
    setChecks(out);
  };

  if (loading) return <Loader2 className="h-6 w-6 animate-spin mx-auto mt-16" />;
  if (!user) {
    return (
      <div className="max-w-xl mx-auto py-16 text-center space-y-3">
        <p>Giveaway details are for Dream Guilds members. In Discord: <code>/giveaway verify</code>.</p>
        <Link href={`/login?next=/giveaways/${id}`}><Button>Sign in</Button></Link>
      </div>
    );
  }
  if (error) return <p className="text-center text-destructive mt-16">{error}</p>;
  if (!data) return <Loader2 className="h-6 w-6 animate-spin mx-auto mt-16" />;

  const g = data.giveaway;
  const order = data.draw.order ?? [];
  const winnerIds = new Set(g.winners.map((w) => w.discord_id));
  const shown = showAll ? order : order.slice(0, 30);

  return (
    <div className="max-w-3xl mx-auto space-y-4">
      <Link href="/giveaways" className="text-sm text-muted-foreground hover:text-foreground inline-flex items-center gap-1">
        <ArrowLeft className="h-4 w-4" /> All giveaways
      </Link>

      <Card>
        <CardHeader className="pb-2">
          <CardTitle>{g.title}</CardTitle>
          <CardDescription>
            {g.host_name && `Hosted by ${g.host_name} · `}{g.donor_name && `prize from ${g.donor_name} · `}
            {g.drawn_at ? `Drawn ${new Date(g.drawn_at).toLocaleString('en-GB')}` : `Ends ${new Date(g.ends_at).toLocaleString('en-GB')}`} · {g.entrant_count} entered · ID {g.short}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3 text-sm">
          {data.spiel && <p className="whitespace-pre-line text-muted-foreground">{data.spiel.replace(/<a?:(\w+):\d+>/g, ':$1:')}</p>}
          <PrizeList g={g} />
          {g.winners.length > 0 && (
            <div className="space-y-1 pt-2 border-t border-border/60">
              {g.winners.map((w) => (
                <div key={w.place} className="flex flex-wrap items-center gap-x-2">
                  <span>{place(w.place)}</span>
                  <span className="text-muted-foreground">{w.prize}</span>
                  <Person id={w.discord_id} names={data.names} />
                  {w.dd?.roll && <span className="text-xs">🎲 {w.dd.pick}→{w.dd.roll}{w.dd.hit ? ' DOUBLE' : ''}</span>}
                  {w.rerolls > 0 && <span className="text-xs text-muted-foreground">🔁 {w.rerolls}×</span>}
                </div>
              ))}
            </div>
          )}
          {data.history.length > 0 && (
            <div className="pt-2 border-t border-border/60 space-y-0.5 text-xs text-muted-foreground">
              <div className="font-medium text-foreground">Rerolls</div>
              {data.history.map((h, i) => (
                <div key={i}>
                  {place(h.place)} <Person id={h.discord_id} names={data.names} /> replaced ({h.reason}) · {new Date(h.at).toLocaleString('en-GB')}
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-base flex items-center gap-2"><ShieldCheck className="h-4 w-4 text-crystal" /> Fair draw</CardTitle>
          <CardDescription>
            The winner order comes from a public random number (drand) published after the giveaway closed, so nobody could know or pick it.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3 text-sm">
          {!data.draw.randomness ? (
            <p>
              Not drawn yet. It will use drand round{' '}
              {data.draw.url ? <a href={data.draw.url} target="_blank" rel="noreferrer" className="underline">{data.draw.round}</a> : '?'}, published just after the end.
            </p>
          ) : (
            <>
              <div className="grid gap-1 text-xs font-mono break-all">
                <div><span className="text-muted-foreground">round </span><a href={data.draw.url!} target="_blank" rel="noreferrer" className="underline">{data.draw.round}</a></div>
                <div><span className="text-muted-foreground">randomness </span>{data.draw.randomness}</div>
                <div><span className="text-muted-foreground">entrants hash </span>{data.draw.entrants_hash}</div>
              </div>
              <Button size="sm" onClick={verify}><ShieldCheck className="h-4 w-4 mr-1" /> Check it in my browser</Button>
              {checks && (
                <div className="space-y-1">
                  {checks.map((c, i) => (
                    <div key={i} className="flex items-start gap-2">
                      {c.ok === true ? <CheckCircle2 className="h-4 w-4 text-green-500 mt-0.5" /> : c.ok === false ? <XCircle className="h-4 w-4 text-destructive mt-0.5" /> : <Loader2 className="h-4 w-4 mt-0.5" />}
                      <span>{c.label}{c.note && <span className="text-muted-foreground"> · {c.note}</span>}</span>
                    </div>
                  ))}
                </div>
              )}
              <details className="text-xs text-muted-foreground">
                <summary className="cursor-pointer">How it works</summary>
                <p className="mt-1">
                  The Discord IDs of everyone who entered are sorted. seed = sha256(randomness + &quot;:&quot; + giveaway id). A Fisher–Yates
                  shuffle takes each random step from sha256(seed + &quot;:&quot; + counter). Winners are the first people in the order who are
                  eligible (a character in a Dream guild); a reroll takes the next one. The Daily Double die uses the first round after the
                  winner picks: sha256(randomness + &quot;:&quot; + id + &quot;:dice:&quot; + place), 1–6.
                </p>
              </details>
              <div>
                <div className="font-medium mb-1">Drawn order</div>
                <ol className="grid sm:grid-cols-2 gap-x-6 gap-y-0.5">
                  {shown.map((d, i) => (
                    <li key={d} className={`flex gap-2 ${winnerIds.has(d) ? 'font-semibold' : ''}`}>
                      <span className="w-7 text-right tabular-nums text-muted-foreground">{i + 1}.</span>
                      <Person id={d} names={data.names} />
                      {winnerIds.has(d) && <span>🎉</span>}
                    </li>
                  ))}
                </ol>
                {order.length > shown.length && (
                  <Button variant="ghost" size="sm" className="mt-1" onClick={() => setShowAll(true)}>Show all {order.length}</Button>
                )}
              </div>
            </>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
