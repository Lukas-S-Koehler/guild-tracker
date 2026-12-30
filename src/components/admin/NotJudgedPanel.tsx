'use client';

import { useEffect, useMemo, useState } from 'react';
import { Check, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { useApiClient } from '@/lib/api-client';
import { Avatar } from '@/components/CharacterAvatar';
import ExcludedMembers from '@/components/admin/ExcludedMembers';
import { EXEMPT_RANKS, exemptIdsFor, isExemptCharacter, policyFromSettings, type ExcludedMember, type ExemptRank } from '@/lib/activity-policy';
import type { NotJudgedData, RosterChar } from '@/app/api/admin/not-judged/route';

const rankText = (p: string | null) => (p ? p.charAt(0) + p.slice(1).toLowerCase() : '');

/**
 * Admin → Guilds → Not judged: who the activity checks skip permanently (rank + exclude list,
 * with their alts in this guild), previewed live before saving. Holidays (/away) are separate.
 */
export default function NotJudgedPanel({ guildId }: { guildId: string }) {
  const api = useApiClient();
  const [data, setData] = useState<NotJudgedData | null>(null);
  const [rank, setRank] = useState<ExemptRank>('DEPUTY');
  const [excluded, setExcluded] = useState<ExcludedMember[]>([]);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setData(null);
    setError(null);
    api.get(`/api/admin/not-judged?guild=${guildId}`, { guildId })
      .then(async (r) => {
        const d = await r.json();
        if (!r.ok) throw new Error(d.error || 'Failed to load');
        setData(d);
        setRank(d.exempt_min_rank);
        setExcluded(d.excluded);
      })
      .catch((e) => setError(e instanceof Error ? e.message : 'Failed to load'));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [guildId]);

  // Live preview with the unsaved choices.
  const groups = useMemo(() => {
    if (!data) return [];
    const policy = policyFromSettings({ exempt_min_rank: rank, activity_excluded: excluded });
    const mainToAlts = new Map(Object.entries(data.main_to_alts));
    const altToMain = new Map<string, string>();
    mainToAlts.forEach((alts, main) => alts.forEach((a) => altToMain.set(a, main)));
    const exempt = exemptIdsFor(policy, data.roster, mainToAlts, altToMain);
    const byId = new Map(data.roster.map((m) => [m.id, m]));
    const out: Array<{ main: RosterChar; chars: Array<{ c: RosterChar; why: string[] }> }> = [];
    const seen = new Set<string>();
    for (const m of data.roster) {
      if (!exempt.has(m.id)) continue;
      const mainId = altToMain.get(m.id) ?? m.id;
      if (seen.has(mainId)) continue;
      seen.add(mainId);
      const ids = [mainId, ...(mainToAlts.get(mainId) ?? [])].filter((id) => byId.has(id));
      out.push({
        main: byId.get(mainId)!,
        chars: ids.map((id) => {
          const c = byId.get(id)!;
          const why: string[] = [];
          const ex = excluded.find((e) => e.member_id === id);
          if (ex) why.push(`Excluded${ex.reason ? `: ${ex.reason}` : ''}`);
          else if (isExemptCharacter(policyFromSettings({ exempt_min_rank: rank }), c)) why.push(rankText(c.position));
          else why.push('Alt');
          return { c, why };
        }),
      });
    }
    return out.sort((a, b) => a.main.ign.localeCompare(b.main.ign));
  }, [data, rank, excluded]);

  const dirty = !!data && (rank !== data.exempt_min_rank || JSON.stringify(excluded) !== JSON.stringify(data.excluded));

  const save = async () => {
    setSaving(true);
    setMsg(null);
    try {
      const res = await api.put(`/api/admin/not-judged?guild=${guildId}`, { exempt_min_rank: rank, excluded }, { guildId });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error || 'Save failed');
      setData((cur) => (cur ? { ...cur, exempt_min_rank: rank, excluded } : cur));
      setMsg({ ok: true, text: 'Saved. Applies from the next check.' });
    } catch (e) {
      setMsg({ ok: false, text: e instanceof Error ? e.message : 'Save failed' });
    } finally {
      setSaving(false);
    }
  };

  if (error) return <p className="text-sm text-destructive">{error}</p>;
  if (!data) return <div className="flex justify-center py-6"><Loader2 className="h-4 w-4 animate-spin text-muted-foreground" /></div>;

  return (
    <div className="space-y-5">
      <p className="text-sm text-muted-foreground max-w-2xl">
        Never flagged, warned or highlighted by the activity checks. A character&apos;s alts <b>in this guild</b> come along;
        alts in another Dream guild are judged there. Holidays (<code>/away</code>) are separate and temporary.
      </p>

      <div className="grid gap-5 lg:grid-cols-2">
        <div className="space-y-4">
          <div>
            <Label className="text-xs text-muted-foreground">By rank</Label>
            <select value={rank} onChange={(e) => setRank(e.target.value as ExemptRank)} className="mt-1 block h-9 rounded-md border bg-background px-2 text-sm">
              {EXEMPT_RANKS.map((r) => <option key={r.id} value={r.id}>{r.label}</option>)}
            </select>
          </div>
          <div>
            <Label className="text-xs text-muted-foreground">Excluded members (permanent)</Label>
            <div className="mt-1"><ExcludedMembers guildId={guildId} value={excluded} onChange={setExcluded} /></div>
          </div>
          <div className="flex items-center gap-3">
            <Button size="sm" onClick={save} disabled={saving || !dirty}>
              {saving ? <Loader2 className="h-3 w-3 mr-1 animate-spin" /> : <Check className="h-3 w-3 mr-1" />}Save
            </Button>
            {dirty && <span className="text-xs text-amber-400">Unsaved changes (preview on the right)</span>}
            {msg && <span className={`text-xs ${msg.ok ? 'text-emerald-400' : 'text-destructive'}`}>{msg.text}</span>}
          </div>
        </div>

        <div className="space-y-2">
          <p className="text-sm font-medium">Not judged now <span className="text-muted-foreground font-normal">· {groups.length} account{groups.length === 1 ? '' : 's'}, {groups.reduce((s, g) => s + g.chars.length, 0)} characters</span></p>
          {groups.length === 0 && <p className="text-xs text-muted-foreground">Everyone is judged.</p>}
          <div className="space-y-2">
            {groups.map((g) => (
              <div key={g.main.id} className="rounded-md border p-2">
                {g.chars.map(({ c, why }, i) => (
                  <div key={c.id} className={`flex items-center gap-2 text-sm ${i > 0 ? 'ml-5 mt-1 border-l pl-3' : ''}`}>
                    <Avatar src={c.avatar_url} size={i === 0 ? 7 : 6} />
                    <span className={i === 0 ? 'font-medium' : ''}>{c.ign}</span>
                    {c.total_level ? <span className="text-xs text-muted-foreground">Lv {c.total_level}</span> : null}
                    <span className="ml-auto flex flex-wrap justify-end gap-1">
                      {why.map((w) => (
                        <span key={w} className={`rounded border px-1.5 py-px text-[10px] ${w.startsWith('Excluded') ? 'border-amber-500/40 text-amber-400' : w === 'Alt' ? 'border-border text-muted-foreground' : 'border-crystal/40 text-crystal'}`}>{w}</span>
                      ))}
                    </span>
                  </div>
                ))}
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
