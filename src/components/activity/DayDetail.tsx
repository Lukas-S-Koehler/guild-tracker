'use client';

import { useEffect, useState } from 'react';
import { Loader2, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { formatGold } from '@/lib/utils';
import { useApiClient } from '@/lib/api-client';
import { contributionCounted, contributionItem, contributionKind, questNote } from '@/lib/contributions';
import { countedGold, type ActivityPolicy } from '@/lib/activity-policy';
import type { Column, GridMember, ItemImages } from '@/lib/activity-grid';
import ItemIcon from '@/components/guide/ItemIcon';

interface Donation { item_name: string; quantity: number; unit_price: number; gold_value: number }
interface DayLog {
  id: string;
  raids: number;
  gold_donated: number;
  deposits_gold: number;
  met_requirement: boolean;
  members: { id: string; ign: string } | null;
  donations: Donation[];
}

/** What a member (and their alts) did on one day, or a week summary for "All". */
export default function DayDetail({
  guildId,
  member,
  col,
  policy,
  images,
  onClose,
}: {
  guildId: string;
  member: GridMember;
  col: Column;
  policy: ActivityPolicy;
  images: ItemImages;
  onClose: () => void;
}) {
  const api = useApiClient();
  const single = col.days.length === 1;
  const day = col.days[0]!;
  const [logs, setLogs] = useState<DayLog[] | null>(single ? null : []);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!single) return;
    const ids = new Set([member.id, ...member.alts.map((a) => a.id)]);
    api.get(`/api/guild-activity?date=${day}`, { guildId })
      .then(async (r) => {
        if (!r.ok) throw new Error((await r.json()).error || 'Failed to load');
        return r.json();
      })
      .then((data: DayLog[]) => setLogs(data.filter((l) => l.members && ids.has(l.members.id))))
      .catch((e) => setError(e instanceof Error ? e.message : 'Failed to load'));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [guildId, day, single, member.id]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const title = single ? day : `${col.days[0]} → ${col.days[col.days.length - 1]}`;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4" onClick={onClose}>
      <div className="w-full max-w-lg max-h-[85vh] overflow-y-auto rounded-lg border bg-background p-5 space-y-4" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold">{member.ign}</h2>
            <p className="text-sm text-muted-foreground">{title}{member.alts.length ? ` · incl. ${member.alts.map((a) => a.ign).join(', ')}` : ''}</p>
          </div>
          <Button variant="ghost" size="icon" onClick={onClose} aria-label="Close"><X className="h-4 w-4" /></Button>
        </div>

        {!single && (
          <div className="space-y-1 text-sm">
            {col.days.map((d) => {
              const c = member.cells[d];
              const g = c ? countedGold(policy, c.gold, c.deposits) : 0;
              return (
                <div key={d} className="flex justify-between border-b border-border/50 py-1">
                  <span>{d}</span>
                  <span className="text-muted-foreground">{c ? `${formatGold(g)} gold · ${c.raids} raids${policy.period === 'daily' ? (c.met ? ' · met' : ' · not met') : ''}` : 'nothing'}</span>
                </div>
              );
            })}
          </div>
        )}

        {single && error && <p className="text-sm text-destructive">{error}</p>}
        {single && !logs && !error && <div className="flex justify-center py-6"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>}
        {single && logs && logs.length === 0 && <p className="text-sm text-muted-foreground">No guild activity this day.</p>}

        {single && logs?.map((log) => {
          const challenge = log.donations.filter((d) => contributionKind(d.item_name) === 'challenge');
          const quest = log.donations.filter((d) => contributionKind(d.item_name) === 'quest');
          const deposits = log.donations.filter((d) => contributionKind(d.item_name) === 'deposit');
          const questCounted = quest.some((d) => contributionCounted(d.item_name));
          const total = countedGold(policy, log.gold_donated, log.deposits_gold || 0);
          return (
            <div key={log.id} className="space-y-3 rounded-md border p-3">
              <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                <span className="font-medium">{log.members?.ign}</span>
                <span className="text-muted-foreground">
                  {log.raids} raids · <span className={log.met_requirement ? 'text-emerald-400' : 'text-amber-400'}>{formatGold(total)}</span>
                  {policy.period === 'daily' && <> / {formatGold(policy.dailyRequirement)} {log.met_requirement ? '✓' : ''}</>}
                </span>
              </div>
              <Lines title="Challenges" rows={challenge} images={images} />
              <Lines title="Stockpile deposits" rows={deposits} images={images} />
              <Lines title={`Guild quests (${questNote(questCounted)})`} rows={quest} images={images} muted />
            </div>
          );
        })}
      </div>
    </div>
  );
}

function Lines({ title, rows, images, muted }: { title: string; rows: Donation[]; images: ItemImages; muted?: boolean }) {
  if (!rows.length) return null;
  return (
    <div>
      <p className="text-xs font-medium text-muted-foreground mb-1">{title}</p>
      <div className={`space-y-0.5 ${muted ? 'opacity-75' : ''}`}>
        {rows.map((d, i) => (
          <div key={i} className="flex items-center justify-between gap-3 text-xs">
            <span className="flex items-center gap-2">
              <ItemIcon src={images[contributionItem(d.item_name).toLowerCase()]?.image_url} quality={images[contributionItem(d.item_name).toLowerCase()]?.quality} size="xs" alt="" />
              {contributionItem(d.item_name)}
            </span>
            <span className="text-muted-foreground tabular-nums">{d.quantity.toLocaleString()} × {formatGold(d.unit_price)} = {formatGold(d.gold_value)}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
