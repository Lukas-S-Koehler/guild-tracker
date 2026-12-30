'use client';

import { useRef, useState } from 'react';
import Link from 'next/link';
import { ShieldCheck } from 'lucide-react';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { policySummary, requirementText, type ActivityPolicy } from '@/lib/activity-policy';

/** Small square: the guild's activity policy on hover or click. */
export default function PolicyChip({ policy, settingsHref }: { policy: ActivityPolicy; settingsHref: string | null }) {
  const [open, setOpen] = useState(false);
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const show = () => { if (closeTimer.current) clearTimeout(closeTimer.current); setOpen(true); };
  const hide = () => { closeTimer.current = setTimeout(() => setOpen(false), 150); };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          onMouseEnter={show}
          onMouseLeave={hide}
          aria-label={`Activity policy: ${requirementText(policy)}`}
          className="flex h-7 w-7 items-center justify-center rounded-md border border-crystal/30 bg-crystal/5 text-crystal transition-colors hover:bg-crystal/15"
        >
          <ShieldCheck className="h-4 w-4" />
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-80 space-y-2 text-sm" onMouseEnter={show} onMouseLeave={hide}>
        <p className="font-medium flex items-center gap-1.5"><ShieldCheck className="h-4 w-4 text-crystal" />Activity policy</p>
        <div className="space-y-1 text-muted-foreground">
          {policySummary(policy).map((l) => <p key={l}>{l}</p>)}
        </div>
        {settingsHref && (
          <div className="flex gap-3 border-t pt-2 text-xs">
            <Link href={`${settingsHref}&view=settings`} className="text-crystal hover:underline">Edit policy</Link>
            <Link href={`${settingsHref}&view=not-judged`} className="text-crystal hover:underline">Not judged</Link>
          </div>
        )}
      </PopoverContent>
    </Popover>
  );
}
