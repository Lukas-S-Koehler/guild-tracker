'use client';

import { useMemo, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import type { GridMember } from '@/lib/activity-grid';
import { Avatar } from '@/components/CharacterAvatar';

/** Pick members (rows = account; alts come along). Empty selection = everyone. */
export default function MemberFilter({
  members,
  selected,
  onChange,
}: {
  members: GridMember[];
  selected: Set<string>;
  onChange: (next: Set<string>) => void;
}) {
  const [q, setQ] = useState('');
  const sorted = useMemo(() => [...members].sort((a, b) => a.ign.localeCompare(b.ign)), [members]);
  const shown = sorted.filter((m) => !q || [m.ign, ...m.alts.map((a) => a.ign)].some((n) => n.toLowerCase().includes(q.toLowerCase())));

  const toggle = (id: string) => {
    const next = new Set(selected);
    if (next.has(id)) next.delete(id); else next.add(id);
    onChange(next);
  };

  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button variant="outline" size="sm">
          {selected.size > 0 && (
            <span className="mr-1.5 flex -space-x-1.5">
              {members.filter((m) => selected.has(m.id)).slice(0, 3).map((m) => <Avatar key={m.id} src={m.avatar_url} size={5} />)}
            </span>
          )}
          {selected.size ? `${selected.size} member${selected.size === 1 ? '' : 's'}` : 'Filter members'}
          <ChevronDown className="h-4 w-4 ml-1.5" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-64 p-2 space-y-2">
        <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search" className="h-8" />
        <div className="max-h-72 overflow-y-auto space-y-0.5">
          {shown.map((m) => (
            <label key={m.id} className="flex items-center gap-2 rounded px-1.5 py-1 text-sm hover:bg-muted cursor-pointer">
              <input type="checkbox" className="rounded" checked={selected.has(m.id)} onChange={() => toggle(m.id)} />
              <Avatar src={m.avatar_url} size={6} />
              <span className="truncate">{m.ign}</span>
              {m.alts.length > 0 && <span className="text-xs text-muted-foreground">+{m.alts.length}</span>}
            </label>
          ))}
          {shown.length === 0 && <p className="px-1.5 py-2 text-sm text-muted-foreground">No match</p>}
        </div>
        {selected.size > 0 && (
          <Button variant="ghost" size="sm" className="w-full" onClick={() => onChange(new Set())}>Clear</Button>
        )}
      </PopoverContent>
    </Popover>
  );
}
