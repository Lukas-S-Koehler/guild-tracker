'use client';

import { useEffect } from 'react';
import { notFound, useParams } from 'next/navigation';
import GuideGate, { SignInPrompt } from '@/components/guide/GuideAccess';
import { isPublicGuide } from '@/lib/guide-access';
import { guidePage, shortTitle } from '@/lib/game-guide';
import { GuideSectionCard } from '@/components/guide/GuideBlocks';
import GuideTabs from '@/components/guide/GuideTabs';
import PetStatsTable from '@/components/guide/PetStatsTable';
import PetGallery from '@/components/guide/PetGallery';
import { GearHands, GearOverview, GearSlots, GearUpgrades, GearWeights } from '@/components/guide/GearGuide';
import { MarketMembership, MarketTradeCalc, MarketTradeItems } from '@/components/guide/MarketGuide';

function GuideDoc({ slug }: { slug: string }) {
  const page = guidePage(slug);

  // Content renders after auth, so the browser's own #hash jump misses. Redo it once mounted.
  useEffect(() => {
    const id = decodeURIComponent(window.location.hash.slice(1));
    if (id) requestAnimationFrame(() => document.getElementById(id)?.scrollIntoView());
  }, [slug]);

  if (!page) notFound();

  return (
    <div className="mx-auto max-w-6xl space-y-4">
      <div>
        <h1 className="text-2xl font-bold">{page.emoji} {page.title}</h1>
        <p className="text-sm text-muted-foreground">
          {page.blurb} Every section and heading has a 🔗 button: copy the link to answer a question in Discord.
        </p>
      </div>
      <GuideTabs />

      <div className="lg:grid lg:grid-cols-[13rem_1fr] lg:gap-8">
        <aside className="hidden lg:block">
          <nav className="sticky top-20 max-h-[calc(100vh-6rem)] overflow-y-auto border-l pl-3 space-y-1 text-sm">
            {page.sections.map((s) => (
              <a key={s.id} href={`#${s.id}`} className="block text-muted-foreground hover:text-primary truncate">
                {s.emoji} {shortTitle(s)}
              </a>
            ))}
          </nav>
        </aside>

        <div className="min-w-0 space-y-6">
          <nav className="flex flex-wrap gap-2 lg:hidden">
            {page.sections.map((s) => (
              <a key={s.id} href={`#${s.id}`} className="rounded-full border px-3 py-1 text-xs hover:bg-muted transition-colors">
                {s.emoji} {shortTitle(s)}
              </a>
            ))}
          </nav>
          {page.sections.map((s) => (
            <GuideSectionCard key={s.id} section={s} lead={s.webExtra === 'market-membership' ? <MarketMembership /> : undefined}>
              {s.webExtra === 'pet-stats' && <PetStatsTable />}
              {s.webExtra === 'pet-gallery' && <PetGallery />}
              {s.webExtra === 'gear-overview' && <GearOverview />}
              {s.webExtra === 'gear-hands' && <GearHands />}
              {s.webExtra === 'gear-weights' && <GearWeights />}
              {s.webExtra === 'gear-slots' && <GearSlots />}
              {s.webExtra === 'gear-upgrades' && <GearUpgrades />}
              {s.webExtra === 'market-trade-items' && <MarketTradeItems />}
              {s.webExtra === 'market-trade-calc' && <MarketTradeCalc />}
            </GuideSectionCard>
          ))}
          {page.kind === 'new-player' && <SignInPrompt />}
        </div>
      </div>
    </div>
  );
}

export default function GuideSlugPage() {
  const { slug } = useParams<{ slug: string }>();
  return (
    <GuideGate publicPage={isPublicGuide(`/guide/${slug}`)}>
      <GuideDoc slug={slug} />
    </GuideGate>
  );
}
