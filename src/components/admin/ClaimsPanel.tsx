'use client';

import { useCallback, useEffect, useState } from 'react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Check, Clock, Globe, KeyRound, Link2, Loader2, ShieldCheck, UserCheck, Users, X } from 'lucide-react';

/** Shown instead of actions when the claim's user (or the role it grants) ranks at or above you. */
function RankedAbove() {
  return <span className="text-xs text-muted-foreground" title="You can only act on people ranked below you">ranked at or above you</span>;
}

type Status = 'pending' | 'approved' | 'rejected';

interface ClaimRow {
  id: string;
  user_id: string;
  user_name: string;
  status: Status;
  note: string | null;
  requested_at: string;
  reviewed_at: string | null;
  guild_name: string | null;
  /** Hierarchy (src/lib/role-hierarchy.ts): may reject/revoke this user's claim. */
  can_manage?: boolean;
  /** May approve: the character's in-game position grants a role below yours. */
  can_approve?: boolean;
  member: { id: string; ign: string; avatar_url: string | null; total_level: number | null; discord_username: string | null };
}

interface SearchResult {
  member_id: string;
  ign: string;
  guild_nickname: string | null;
  taken: boolean;
}


export default function ClaimsAdmin() {
  const [status, setStatus] = useState<Status>('pending');
  const [rows, setRows] = useState<ClaimRow[] | null>(null);
  const [isSuper, setIsSuper] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    setRows(null);
    setError(null);
    const res = await fetch(`/api/admin/claims?status=${status}`, { cache: 'no-store' });
    const data = await res.json();
    if (!res.ok) {
      setError(data.error ?? 'Failed to load');
      setRows([]);
      return;
    }
    setRows(data.claims);
    setIsSuper(!!data.is_super_admin);
  }, [status]);

  useEffect(() => {
    load();
  }, [load]);

  async function act(row: ClaimRow, action: 'approve' | 'reject' | 'revoke') {
    const note = action === 'approve' ? null : prompt(action === 'reject' ? 'Reason (optional, shown to the user)' : 'Reason for revoking (optional)');
    if (note === null && action !== 'approve') return;
    setBusy(row.id);
    const res = await fetch('/api/admin/claims', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: row.id, action, note: note || null }),
    });
    const data = await res.json();
    setBusy(null);
    if (!res.ok) return setError(data.error ?? 'Action failed');
    load();
  }

  return (
    <div className="max-w-5xl space-y-4">
      <div className="flex items-center gap-2">
        <UserCheck className="h-6 w-6 text-primary" />
        <h2 className="text-lg font-semibold">Character claims</h2>
        <span className="text-sm text-muted-foreground ml-2">{isSuper ? 'All guilds' : 'Characters in guilds you lead / officer'}</span>
      </div>

      <StatsStrip refreshKey={rows} />

      <AssignCard onDone={load} />

      <Card>
        <CardHeader className="pb-2 flex-row items-center gap-2 space-y-0">
          <CardTitle className="text-base">Requests</CardTitle>
          <div className="ml-auto flex gap-1">
            {(['pending', 'approved', 'rejected'] as Status[]).map((s) => (
              <Button key={s} size="sm" variant={status === s ? 'default' : 'outline'} onClick={() => setStatus(s)} className="capitalize">{s}</Button>
            ))}
          </div>
        </CardHeader>
        <CardContent>
          {error && <p className="text-sm text-red-500 mb-2">{error}</p>}
          {!rows ? (
            <Loader2 className="h-5 w-5 animate-spin" />
          ) : rows.length === 0 ? (
            <p className="text-sm text-muted-foreground">Nothing {status}.</p>
          ) : (
            <table className="w-full text-sm">
              <thead className="text-xs text-muted-foreground text-left">
                <tr><th className="py-1">Website user</th><th>Character</th><th>Guild</th><th>Discord</th><th>Requested</th><th /></tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id} className="border-t">
                    <td className="py-1.5">{r.user_name}</td>
                    <td className="flex items-center gap-1.5 py-1.5">
                      {r.member.avatar_url && <img src={r.member.avatar_url} alt="" className="h-6 w-6 rounded" />}
                      {r.member.ign}
                    </td>
                    <td><Badge variant="secondary">{r.guild_name ?? 'left'}</Badge></td>
                    <td className="text-xs text-muted-foreground">{r.member.discord_username ?? '—'}</td>
                    <td className="text-xs text-muted-foreground">
                      {new Date(r.requested_at).toLocaleDateString()}
                      {r.note && <div>“{r.note}”</div>}
                    </td>
                    <td className="text-right whitespace-nowrap">
                      {busy === r.id ? (
                        <Loader2 className="h-4 w-4 animate-spin inline" />
                      ) : status === 'pending' ? (
                        <>
                          {r.can_approve !== false && <Button size="sm" className="h-7 mr-1" onClick={() => act(r, 'approve')}><Check className="h-3.5 w-3.5 mr-1" />Approve</Button>}
                          {r.can_manage !== false && <Button size="sm" variant="outline" className="h-7" onClick={() => act(r, 'reject')}><X className="h-3.5 w-3.5 mr-1" />Reject</Button>}
                          {r.can_approve === false && r.can_manage === false && <RankedAbove />}
                        </>
                      ) : status === 'approved' ? (
                        r.can_manage !== false ? <Button size="sm" variant="outline" className="h-7" onClick={() => act(r, 'revoke')}>Revoke</Button> : <RankedAbove />
                      ) : r.can_approve !== false ? (
                        <Button size="sm" variant="outline" className="h-7" onClick={() => act(r, 'approve')}>Approve anyway</Button>
                      ) : (
                        <RankedAbove />
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </CardContent>
      </Card>

      {isSuper && <GuildAccessCard />}
    </div>
  );
}

interface Stats {
  scope: 'all' | 'own';
  website_users: { total: number; new_7d: number } | null;
  users_with_access: number;
  manual_overrides: number;
  guild_members: number;
  linked_members: number;
  pending_claims: number;
  approved_7d: number;
  guilds: { id: string; tag: string; members: number; linked: number; pending: number }[];
}

function Tile({ icon: Icon, label, value, sub, accent }: { icon: typeof Users; label: string; value: string | number; sub?: string; accent?: string }) {
  return (
    <div className="rounded-lg border bg-card p-3 flex items-start gap-3">
      <div className={`rounded-md p-2 ${accent ?? 'bg-primary/10 text-primary'}`}><Icon className="h-4 w-4" /></div>
      <div className="min-w-0">
        <div className="text-xs text-muted-foreground">{label}</div>
        <div className="text-xl font-semibold tabular-nums leading-tight">{value}</div>
        {sub && <div className="text-xs text-muted-foreground truncate">{sub}</div>}
      </div>
    </div>
  );
}

/** Header numbers: accounts, members, how many members are linked, per-guild coverage bars. */
function StatsStrip({ refreshKey }: { refreshKey: unknown }) {
  const [s, setS] = useState<Stats | null>(null);
  useEffect(() => {
    fetch('/api/admin/claims/stats', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then(setS)
      .catch(() => setS(null));
  }, [refreshKey]);
  if (!s) return null;

  const pct = s.guild_members ? Math.round((s.linked_members / s.guild_members) * 100) : 0;
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
        {s.website_users ? (
          <Tile icon={Globe} label="Website accounts" value={s.website_users.total} sub={`+${s.website_users.new_7d} this week`} />
        ) : (
          <Tile icon={KeyRound} label="Users with access" value={s.users_with_access} sub="in your guilds" />
        )}
        <Tile icon={Users} label={s.scope === 'all' ? 'Guild members' : 'Members (your guilds)'} value={s.guild_members} sub={`${s.guilds.length} guild${s.guilds.length === 1 ? '' : 's'}`} accent="bg-sky-500/10 text-sky-500" />
        <Tile icon={Link2} label="Linked to an account" value={`${pct}%`} sub={`${s.linked_members} of ${s.guild_members} characters`} accent="bg-green-500/10 text-green-500" />
        <Tile
          icon={Clock}
          label="Pending claims"
          value={s.pending_claims}
          sub={`${s.approved_7d} approved this week`}
          accent={s.pending_claims ? 'bg-amber-500/10 text-amber-500' : 'bg-muted text-muted-foreground'}
        />
      </div>
      {s.guilds.length > 1 && (
        <div className="rounded-lg border bg-card p-3 space-y-1.5">
          <div className="text-xs text-muted-foreground flex items-center gap-1.5">
            <ShieldCheck className="h-3.5 w-3.5" /> Linked characters per guild
            {s.scope === 'all' && <span className="ml-auto">{s.users_with_access} users with access · {s.manual_overrides} manual overrides</span>}
          </div>
          {s.guilds.map((g) => {
            const p = g.members ? (g.linked / g.members) * 100 : 0;
            const pp = g.members ? (g.pending / g.members) * 100 : 0;
            return (
              <div key={g.id} className="flex items-center gap-2 text-xs">
                <span className="w-10 font-medium">{g.tag}</span>
                <div className="flex-1 h-2 rounded-full bg-muted overflow-hidden flex">
                  <div className="h-full bg-green-500" style={{ width: `${p}%` }} />
                  <div className="h-full bg-amber-500/70" style={{ width: `${pp}%` }} />
                </div>
                <span className="w-24 text-right tabular-nums text-muted-foreground">
                  {g.linked}/{g.members}{g.pending ? ` (+${g.pending})` : ''}
                </span>
              </div>
            );
          })}
          <div className="text-[11px] text-muted-foreground"><span className="text-green-500">■</span> linked · <span className="text-amber-500">■</span> pending claim</div>
        </div>
      )}
    </div>
  );
}

function AssignCard({ onDone }: { onDone: () => void }) {
  const [who, setWho] = useState('');
  const [q, setQ] = useState('');
  const [results, setResults] = useState<SearchResult[]>([]);
  const [picked, setPicked] = useState<SearchResult | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    if (q.trim().length < 2 || picked) return setResults([]);
    const t = setTimeout(async () => {
      const res = await fetch(`/api/account/search?q=${encodeURIComponent(q.trim())}`, { cache: 'no-store' });
      if (res.ok) setResults((await res.json()).results ?? []);
    }, 300);
    return () => clearTimeout(t);
  }, [q, picked]);

  async function assign() {
    if (!picked || !who.trim()) return;
    const body = who.includes('@') ? { email: who.trim(), member_id: picked.member_id } : { username: who.trim(), member_id: picked.member_id };
    const res = await fetch('/api/admin/claims/assign', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const data = await res.json();
    if (!res.ok) return setMsg({ ok: false, text: data.error ?? 'Assign failed' });
    setMsg({ ok: true, text: `Linked ${picked.ign}. Guild access updated (+${data.access.added} / ~${data.access.updated} / −${data.access.removed}).` });
    setPicked(null);
    setQ('');
    setWho('');
    onDone();
  }

  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="text-base">Assign directly</CardTitle>
        <CardDescription>Link a character to a website account without a request. Alts come along automatically.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-2">
        <div className="flex flex-wrap gap-2 items-center">
          <Input className="h-8 w-56" placeholder="Username or email" value={who} onChange={(e) => setWho(e.target.value)} />
          {picked ? (
            <span className="inline-flex items-center gap-1 border rounded px-2 h-8 text-sm">
              {picked.ign} <Badge variant="secondary">{picked.guild_nickname}</Badge>
              <button onClick={() => setPicked(null)}><X className="h-3.5 w-3.5" /></button>
            </span>
          ) : (
            <Input className="h-8 w-56" placeholder="Character IGN…" value={q} onChange={(e) => setQ(e.target.value)} />
          )}
          <Button size="sm" onClick={assign} disabled={!picked || !who.trim()}>Assign</Button>
        </div>
        {!picked && results.length > 0 && (
          <div className="flex flex-wrap gap-1">
            {results.map((r) => (
              <button key={r.member_id} onClick={() => setPicked(r)} className="text-xs border rounded px-2 py-1 hover:bg-muted">
                {r.ign} · {r.guild_nickname}{r.taken ? ' · claimed' : ''}
              </button>
            ))}
          </div>
        )}
        {msg && <p className={`text-sm ${msg.ok ? 'text-green-500' : 'text-red-500'}`}>{msg.text}</p>}
      </CardContent>
    </Card>
  );
}

interface AccessUser {
  user_id: string;
  user_name: string;
  characters: { ign: string; guild: string | null; position: string | null; in_dream_guild: boolean; claimed: boolean }[];
  access: { id: string; guild_id: string; guild_name: string; role: string; source: 'manual' | 'derived' }[];
}

/** Super admin: review existing guild access rows — override, hand back to game sync, or delete. */
function GuildAccessCard() {
  const [users, setUsers] = useState<AccessUser[] | null>(null);
  const [filter, setFilter] = useState<'all' | 'manual' | 'unlinked' | null>(null);
  const [q, setQ] = useState('');
  const [err, setErr] = useState<string | null>(null);

  const load = useCallback(async () => {
    const res = await fetch('/api/admin/guild-access', { cache: 'no-store' });
    const data = await res.json();
    if (!res.ok) return setErr(data.error ?? 'Failed to load');
    setUsers(data.users);
  }, []);
  useEffect(() => {
    load();
  }, [load]);

  async function call(method: 'PATCH' | 'DELETE', body: { id: string; role?: string; source?: string }) {
    setErr(null);
    const res =
      method === 'DELETE'
        ? await fetch(`/api/admin/guild-access?id=${body.id}`, { method })
        : await fetch('/api/admin/guild-access', { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    if (!res.ok) setErr((await res.json()).error ?? 'Failed');
    load();
  }

  const counts = {
    all: users?.length ?? 0,
    manual: (users ?? []).filter((u) => u.access.some((a) => a.source === 'manual')).length,
    unlinked: (users ?? []).filter((u) => u.characters.length === 0).length,
  };
  const shown = (filter ? users ?? [] : []).filter((u) => {
    if (q && !u.user_name.toLowerCase().includes(q.toLowerCase()) && !u.characters.some((c) => c.ign.toLowerCase().includes(q.toLowerCase()))) return false;
    if (filter === 'manual') return u.access.some((a) => a.source === 'manual');
    if (filter === 'unlinked') return u.characters.length === 0;
    return true;
  });

  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="text-base flex items-center gap-2">
          <KeyRound className="h-4 w-4" /> Website permissions <Badge variant="outline" className="font-normal">super admin only</Badge>
        </CardTitle>
        <CardDescription>
          Site role per guild for each account. <b className="text-green-500">derived</b> follows the linked character&apos;s in-game rank
          automatically; <b className="text-amber-400">manual</b> is a fixed override (changing the dropdown makes one).
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="flex flex-wrap gap-2 items-center">
          <Input className="h-8 w-56" placeholder="Filter user or IGN…" value={q} onChange={(e) => setQ(e.target.value)} />
          {(['all', 'manual', 'unlinked'] as const).map((f) => (
            <Button key={f} size="sm" variant={filter === f ? 'default' : 'outline'} onClick={() => setFilter(filter === f ? null : f)}>
              {f === 'manual' ? 'Has manual rows' : f === 'unlinked' ? 'No character linked' : 'All'}
              {users && <span className="ml-1 opacity-60 tabular-nums">{counts[f]}</span>}
            </Button>
          ))}
        </div>
        {err && <p className="text-sm text-red-500">{err}</p>}
        {!users ? (
          <Loader2 className="h-5 w-5 animate-spin" />
        ) : !filter ? (
          <p className="text-xs text-muted-foreground">Pick a filter to show accounts.</p>
        ) : (
          <div className="max-h-[420px] overflow-auto rounded border">
            <table className="w-full text-sm">
              <thead className="sticky top-0 bg-card text-xs text-muted-foreground text-left shadow-[0_1px_0_hsl(var(--border))]">
                <tr><th className="py-1.5 px-2">Account</th><th className="px-2">Character</th><th className="px-2">Access</th></tr>
              </thead>
              <tbody>
                {shown.map((u) => {
                  const main = u.characters.find((c) => c.claimed) ?? u.characters[0];
                  const alts = u.characters.length - (main ? 1 : 0);
                  return (
                    <tr key={u.user_id} className="border-t align-top">
                      <td className="py-1.5 px-2 font-medium whitespace-nowrap">{u.user_name}</td>
                      <td className="py-1.5 px-2 text-xs whitespace-nowrap">
                        {main ? (
                          <span className={main.in_dream_guild ? '' : 'opacity-50'} title={u.characters.map((c) => c.ign).join(', ')}>
                            {main.ign} <span className="text-muted-foreground">· {main.in_dream_guild ? main.guild : 'left'}</span>
                            {alts > 0 && <span className="text-muted-foreground"> +{alts} alt{alts === 1 ? '' : 's'}</span>}
                          </span>
                        ) : (
                          <span className="text-amber-400">none linked</span>
                        )}
                      </td>
                      <td className="py-1 px-2">
                        <div className="flex flex-wrap gap-1">
                          {u.access.length === 0 && <span className="text-xs text-muted-foreground">—</span>}
                          {u.access.map((a) => (
                            <span
                              key={a.id}
                              className={`inline-flex items-center gap-1 rounded border pl-1.5 text-xs ${a.source === 'derived' ? 'border-green-500/40' : 'border-amber-500/50 bg-amber-500/5'}`}
                              title={a.source === 'derived' ? 'derived — follows in-game rank' : 'manual override'}
                            >
                              <span className={`h-1.5 w-1.5 rounded-full ${a.source === 'derived' ? 'bg-green-500' : 'bg-amber-400'}`} />
                              <b>{a.guild_name}</b>
                              <select
                                className="h-6 bg-transparent text-xs outline-none cursor-pointer"
                                value={a.role}
                                onChange={(e) => call('PATCH', { id: a.id, role: e.target.value })}
                                title="Changing the role makes this a manual override"
                              >
                                {['MEMBER', 'OFFICER', 'DEPUTY', 'LEADER'].map((r) => <option key={r}>{r}</option>)}
                              </select>
                              {a.source === 'manual' && u.characters.length > 0 && (
                                <button className="text-[11px] text-primary hover:underline" onClick={() => call('PATCH', { id: a.id, source: 'derived' })} title="Hand back to game sync">
                                  follow game
                                </button>
                              )}
                              <button
                                className="px-1 text-muted-foreground hover:text-red-500"
                                onClick={() => confirm(`Remove ${u.user_name}'s ${a.guild_name} access?`) && call('DELETE', { id: a.id })}
                                title="Remove"
                              >
                                <X className="h-3 w-3" />
                              </button>
                            </span>
                          ))}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {shown.length === 0 && <p className="text-sm text-muted-foreground p-2">Nobody matches.</p>}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
