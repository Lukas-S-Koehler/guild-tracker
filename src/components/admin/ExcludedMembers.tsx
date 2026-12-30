'use client';

import { useEffect, useMemo, useState } from 'react';
import { Plus, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useApiClient } from '@/lib/api-client';
import type { ExcludedMember } from '@/lib/activity-policy';
import { Avatar } from '@/components/CharacterAvatar';

interface RosterMember { id: string; ign: string; avatar_url: string | null; position: string | null }


/**
 * Permanent "not judged" list for a guild (activity policy `activity_excluded`).
 * Their alts in the same guild are excluded with them. Holidays (/away) are the temporary version.
 */
export default function ExcludedMembers({
  guildId,
  value,
  onChange,
}: {
  guildId: string;
  value: ExcludedMember[];
  onChange: (next: ExcludedMember[]) => void;
}) {
  const api = useApiClient();
  const [roster, setRoster] = useState<RosterMember[]>([]);
  const [q, setQ] = useState('');
  const [reason, setReason] = useState('');
  const [open, setOpen] = useState(false);

  useEffect(() => {
    api.get('/api/members/list', { guildId })
      .then((r) => (r.ok ? r.json() : []))
      .then((d) => setRoster(Array.isArray(d) ? d.map((m: any) => ({ id: m.id, ign: m.ign, avatar_url: m.avatar_url, position: m.position })) : []));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [guildId]);

  const byId = useMemo(() => new Map(roster.map((m) => [m.id, m])), [roster]);
  const taken = new Set(value.map((e) => e.member_id));
  const matches = roster
    .filter((m) => !taken.has(m.id) && (!q || m.ign.toLowerCase().includes(q.toLowerCase())))
    .sort((a, b) => a.ign.localeCompare(b.ign))
    .slice(0, 30);

  const add = (m: RosterMember) => {
    onChange([...value, { member_id: m.id, ign: m.ign, reason: reason.trim() || null, by: null, at: new Date().toISOString() }]);
    setQ('');
    setReason('');
    setOpen(false);
  };

  return (
    <div className="space-y-2">
      {value.length === 0 && <p className="text-xs text-muted-foreground">Nobody excluded.</p>}
      {value.map((e) => {
        const m = byId.get(e.member_id);
        return (
          <div key={e.member_id} className="flex items-center gap-2 rounded-md border px-2 py-1.5 text-sm">
            <Avatar src={m?.avatar_url} size={6} />
            <div className="min-w-0 flex-1">
              <span className="font-medium">{m?.ign ?? e.ign}</span>
              {!m && <span className="ml-1 text-xs text-amber-400">(not in guild)</span>}
              {e.reason && <span className="ml-2 text-xs text-muted-foreground">{e.reason}</span>}
            </div>
            <span className="text-xs text-muted-foreground">{new Date(e.at).toLocaleDateString()}</span>
            <Button variant="ghost" size="icon" className="h-6 w-6" onClick={() => onChange(value.filter((x) => x.member_id !== e.member_id))} aria-label={`Remove ${e.ign}`}>
              <X className="h-3.5 w-3.5" />
            </Button>
          </div>
        );
      })}

      {open ? (
        <div className="space-y-2 rounded-md border p-2">
          <div className="flex gap-2">
            <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search member" className="h-8" autoFocus />
            <Input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Reason (optional)" className="h-8" />
          </div>
          <div className="max-h-56 overflow-y-auto">
            {matches.map((m) => (
              <button key={m.id} onClick={() => add(m)} className="flex w-full items-center gap-2 rounded px-1.5 py-1 text-left text-sm hover:bg-muted">
                <Avatar src={m.avatar_url} size={6} />
                <span className="truncate">{m.ign}</span>
                <span className="ml-auto text-xs text-muted-foreground">{m.position ? m.position.charAt(0) + m.position.slice(1).toLowerCase() : ''}</span>
              </button>
            ))}
            {matches.length === 0 && <p className="px-1.5 py-2 text-xs text-muted-foreground">No match</p>}
          </div>
          <Button variant="ghost" size="sm" onClick={() => setOpen(false)}>Cancel</Button>
        </div>
      ) : (
        <Button variant="outline" size="sm" onClick={() => setOpen(true)}><Plus className="h-3.5 w-3.5 mr-1" />Exclude a member</Button>
      )}
    </div>
  );
}
