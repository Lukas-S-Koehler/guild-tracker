'use client';

import { useEffect } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowRight, BookOpen, Lock, Sparkles } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { Button } from '@/components/ui/button';
import { GUIDE_PAGES, pageHref, sectionHref, GUIDE_SECTIONS } from '@/lib/game-guide';
import { OVERVIEW_AREAS } from '@/lib/guide-overview';
import { DEEP_DIVES, isPublicGuide, loginHref } from '@/lib/guide-access';
import GuideTabs from '@/components/guide/GuideTabs';
import GuideGate, { SignInPrompt } from '@/components/guide/GuideAccess';
import { imageOf, useGameImages, type GameImageRef } from '@/lib/use-game-images';

/** In-game image tile, emoji until it loads (or when there is none). */
function AreaIcon({ image, emoji, big = false }: { image?: GameImageRef; emoji: string; big?: boolean }) {
  useGameImages(image ? [image] : []);
  const src = image ? imageOf(image) : null;
  return (
    <span className={`flex shrink-0 items-center justify-center rounded-lg ${big ? 'h-12 w-12 bg-crystal/10 text-2xl' : 'h-10 w-10 bg-muted text-lg'}`}>
      {src ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={src} alt="" className="h-[85%] w-[85%] object-contain drop-shadow" />
      ) : (
        emoji
      )}
    </span>
  );
}

function GuideOverview() {
  const router = useRouter();
  const { user, loading } = useAuth();
  const guest = !loading && !user;
  // Signed out: in-depth links go to sign-in, then back to the guide.
  const gated = (href: string) => (guest && !isPublicGuide(href) ? loginHref(href) : href);

  // Old links (/guide#raids) → the section's new page.
  useEffect(() => {
    const id = decodeURIComponent(window.location.hash.slice(1));
    if (id && GUIDE_SECTIONS.some((s) => s.id === id)) router.replace(sectionHref(id));
  }, [router]);

  const newPlayer = GUIDE_PAGES.find((p) => p.kind === 'new-player')!;
  const reference = GUIDE_PAGES.filter((p) => p.kind === 'reference');

  return (
    <div className="mx-auto max-w-6xl space-y-8">
      {/* Hero */}
      <section className="relative overflow-hidden rounded-2xl border border-crystal/20 bg-gradient-to-br from-crystal/15 via-card to-card px-5 py-8 sm:px-8 sm:py-10 card-surface">
        <div className="pointer-events-none absolute -right-24 -top-24 h-72 w-72 rounded-full bg-crystal/15 blur-3xl" />
        <div className="pointer-events-none absolute -bottom-32 left-1/3 h-64 w-64 rounded-full bg-crystal-deep/30 blur-3xl" />
        <div className="relative max-w-2xl space-y-4">
          <div className="inline-flex items-center gap-1.5 rounded-full border border-crystal/30 bg-crystal/10 px-2.5 py-0.5 text-xs text-crystal-light">
            <BookOpen className="h-3 w-3" /> Written by Dream players
          </div>
          <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">IdleMMO Guide</h1>
          <p className="text-muted-foreground sm:text-lg">
            Every part of the game in a few lines. New? Start with the New Player Guide.
            Want the numbers? Open an in-depth guide.
          </p>
          <div className="flex flex-wrap gap-2 pt-1">
            <Link href={pageHref(newPlayer)}>
              <Button size="lg" className="gap-2">
                {newPlayer.emoji} Start the New Player Guide <ArrowRight className="h-4 w-4" />
              </Button>
            </Link>
            {guest ? (
              <Link href={loginHref('/guide')}>
                <Button size="lg" variant="outline" className="gap-2">
                  <Lock className="h-4 w-4" /> Sign in for in-depth guides
                </Button>
              </Link>
            ) : (
              <a href="#in-depth">
                <Button size="lg" variant="outline">Browse in-depth guides</Button>
              </a>
            )}
          </div>
        </div>
      </section>

      <GuideTabs />

      {/* Guides */}
      <section id="in-depth" className="scroll-mt-20 space-y-3">
        <div className="flex items-end justify-between gap-2">
          <h2 className="text-lg font-bold">In-depth guides</h2>
          {guest && <span className="flex items-center gap-1 text-xs text-muted-foreground"><Lock className="h-3 w-3" /> Free account</span>}
        </div>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {DEEP_DIVES.map((d) => (
            <Link
              key={d.href}
              href={gated(d.href)}
              className="group relative flex flex-col rounded-xl border bg-card p-4 card-surface transition-all hover:-translate-y-0.5 hover:border-crystal/40"
            >
              <div className="flex items-start justify-between">
                <AreaIcon image={d.image} emoji={d.emoji} big />
                {guest
                  ? <Lock className="h-4 w-4 text-muted-foreground" />
                  : <ArrowRight className="h-4 w-4 text-muted-foreground transition-transform group-hover:translate-x-0.5 group-hover:text-crystal" />}
              </div>
              <div className="mt-3 font-semibold">{d.title}</div>
              <p className="mt-1 text-sm text-muted-foreground">{d.blurb}</p>
            </Link>
          ))}
        </div>
        {reference.map((p) => (
          <Link
            key={p.slug}
            href={pageHref(p)}
            className="group flex items-center gap-3 rounded-xl border border-dashed p-3 text-sm transition-colors hover:border-crystal/40 hover:bg-muted/30"
          >
            <span className="text-xl">{p.emoji}</span>
            <span className="font-medium">{p.title}</span>
            <span className="hidden text-muted-foreground sm:inline">· {p.blurb}</span>
            <ArrowRight className="ml-auto h-4 w-4 text-muted-foreground group-hover:text-crystal" />
          </Link>
        ))}
      </section>

      <SignInPrompt next="/guide" compact />

      {/* Game areas */}
      <section className="space-y-3">
        <div>
          <h2 className="text-lg font-bold flex items-center gap-2"><Sparkles className="h-4 w-4 text-crystal" /> The game at a glance</h2>
          <p className="text-sm text-muted-foreground">One card per part of the game. Basics jump into the New Player Guide.</p>
        </div>
        <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-3">
          {OVERVIEW_AREAS.map((a) => {
            const deepLocked = a.deep && guest && !isPublicGuide(a.deep.href);
            return (
              <article key={a.id} id={a.id} className="scroll-mt-20 flex flex-col rounded-xl border bg-card p-4 card-surface">
                <div className="flex items-center gap-3">
                  <AreaIcon image={a.image} emoji={a.emoji} />
                  <h3 className="font-semibold">{a.title}</h3>
                </div>
                <p className="mt-3 flex-1 text-sm leading-relaxed text-muted-foreground">{a.text}</p>
                <div className="mt-4 flex flex-wrap gap-2">
                  {a.basics && (
                    <Link href={a.basics} className="rounded-full border px-3 py-1 text-xs transition-colors hover:bg-muted">
                      Basics →
                    </Link>
                  )}
                  {a.deep && (
                    <Link
                      href={gated(a.deep.href)}
                      className="inline-flex items-center gap-1 rounded-full border border-crystal/40 bg-crystal/5 px-3 py-1 text-xs text-crystal-light transition-colors hover:bg-crystal/10"
                    >
                      {deepLocked && <Lock className="h-3 w-3" />}
                      {a.deep.label} →
                    </Link>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      </section>
      <p className="text-center text-xs text-muted-foreground">More in-depth guides are on the way.</p>
    </div>
  );
}

export default function GuidePage() {
  return (
    <GuideGate publicPage>
      <GuideOverview />
    </GuideGate>
  );
}
