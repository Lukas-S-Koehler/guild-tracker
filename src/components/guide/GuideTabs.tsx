'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { EXTRA_DEEP_DIVES, GUIDE_PAGES, pageHref } from '@/lib/game-guide';

/** Overview · New Player Guide · In depth: <deep dives> · Tools. Plain links (one page family). */
export default function GuideTabs() {
  const path = usePathname();
  const tab = (href: string, label: string) => {
    const active = path === href;
    return (
      <Link
        key={href}
        href={href}
        className={`rounded-md px-3 py-1.5 text-sm transition-colors ${active ? 'bg-primary text-primary-foreground' : 'hover:bg-muted text-muted-foreground'}`}
      >
        {label}
      </Link>
    );
  };
  const deep = GUIDE_PAGES.filter((p) => p.kind === 'deep-dive');
  return (
    <nav className="flex flex-wrap items-center gap-1 border-b pb-3">
      {tab('/guide', '📖 Overview')}
      {GUIDE_PAGES.filter((p) => p.kind === 'new-player').map((p) => tab(pageHref(p), `${p.emoji} ${p.title}`))}
      <span className="ml-2 mr-1 text-xs uppercase tracking-wide text-muted-foreground">In depth</span>
      {deep.map((p) => tab(pageHref(p), `${p.emoji} ${p.title.replace(/ In Depth$/, '')}`))}
      {EXTRA_DEEP_DIVES.map((d) => tab(d.href, `${d.emoji} ${d.tab}`))}
      <span className="flex-1" />
      {GUIDE_PAGES.filter((p) => p.kind === 'reference').map((p) => tab(pageHref(p), `${p.emoji} ${p.title}`))}
    </nav>
  );
}
