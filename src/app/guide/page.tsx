'use client';

import { useEffect } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import ProtectedRoute from '@/components/ProtectedRoute';
import { BookOpen, ArrowRight } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { EXTRA_DEEP_DIVES, GUIDE_PAGES, pageHref, sectionHref, GUIDE_SECTIONS } from '@/lib/game-guide';
import { OVERVIEW_AREAS } from '@/lib/guide-overview';
import GuideTabs from '@/components/guide/GuideTabs';

function GuideOverview() {
  const router = useRouter();
  // Old links (/guide#raids) → the section's new page.
  useEffect(() => {
    const id = decodeURIComponent(window.location.hash.slice(1));
    if (id && GUIDE_SECTIONS.some((s) => s.id === id)) router.replace(sectionHref(id));
  }, [router]);

  const guides = [
    ...GUIDE_PAGES.map((p) => ({ href: pageHref(p), emoji: p.emoji, title: p.title, blurb: p.blurb, kind: p.kind })),
    ...EXTRA_DEEP_DIVES.map((d) => ({ ...d, kind: 'deep-dive' as const })),
  ];
  const order = { 'new-player': 0, 'deep-dive': 1, reference: 2 } as const;
  guides.sort((a, b) => order[a.kind] - order[b.kind]);

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <div>
        <h1 className="text-2xl font-bold flex items-center gap-2">
          <BookOpen className="h-6 w-6 text-primary" />
          IdleMMO Guide
        </h1>
        <p className="text-sm text-muted-foreground">
          Every part of the game in a few lines. New? Start with the New Player Guide. Want the details? Open an in-depth guide.
        </p>
      </div>
      <GuideTabs />

      <div className="grid gap-3 sm:grid-cols-2">
        {guides.map((p) => (
          <Link key={p.href} href={p.href} className="group rounded-lg border p-4 hover:border-primary/50 hover:bg-muted/30 transition-colors">
            <div className="flex items-center justify-between font-semibold">
              <span>{p.emoji} {p.title}</span>
              <ArrowRight className="h-4 w-4 text-muted-foreground group-hover:text-primary" />
            </div>
            <p className="mt-1 text-sm text-muted-foreground">{p.blurb}</p>
          </Link>
        ))}
      </div>

      <h2 className="text-lg font-bold border-b pb-2">Game areas</h2>
      <div className="grid gap-3 md:grid-cols-2">
        {OVERVIEW_AREAS.map((a) => (
          <Card key={a.id} id={a.id} className="scroll-mt-20">
            <CardHeader className="pb-2">
              <CardTitle className="text-base">{a.emoji} {a.title}</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3 text-sm">
              <p className="text-muted-foreground leading-relaxed">{a.text}</p>
              <div className="flex flex-wrap gap-2">
                {a.basics && (
                  <Link href={a.basics} className="rounded-full border px-3 py-1 text-xs hover:bg-muted">
                    Basics →
                  </Link>
                )}
                {a.deep && (
                  <Link href={a.deep.href} className="rounded-full border border-primary/40 bg-primary/5 px-3 py-1 text-xs text-primary hover:bg-primary/10">
                    {a.deep.label} →
                  </Link>
                )}
              </div>
            </CardContent>
          </Card>
        ))}
      </div>
      <p className="text-xs text-muted-foreground">More in-depth guides are on the way.</p>
    </div>
  );
}

export default function GuidePage() {
  return (
    <ProtectedRoute requiredRole="MEMBER">
      <GuideOverview />
    </ProtectedRoute>
  );
}
