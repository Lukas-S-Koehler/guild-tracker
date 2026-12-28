'use client';

// Every pet by grade with its in-game image; best hunter / fighter badges from GRADE_PICKS.
// Click a pet to jump to its row in the stats table (#pet-stats).

import { GRADE_PICKS, PET_TIERS, petsOfTier } from '@/lib/guide-pets';
import { QUALITY_TEXT } from '@/lib/gear-guide';
import { GameIcon } from '@/components/guide/ItemIcon';

export default function PetGallery() {
  return (
    <div className="space-y-2">
      {PET_TIERS.map((t) => {
        const pick = GRADE_PICKS[t];
        const pets = petsOfTier(t);
        if (!pets.length) return null;
        return (
          <div key={t} className="rounded-lg border p-2.5">
            <div className="mb-2 flex flex-wrap items-baseline gap-x-3 gap-y-0.5 text-xs">
              <span className={`font-semibold ${QUALITY_TEXT[t.toUpperCase()] ?? ''}`}>{t}</span>
              <span className="text-muted-foreground">power {pick.power}</span>
              {!pick.hunter.includes('~') && <span className="text-muted-foreground">🏹 best hunter <b className="text-foreground">{pick.hunter}</b></span>}
              {!['any', '—'].includes(pick.fighter) && !pick.fighter.includes('~') && (
                <span className="text-muted-foreground">⚔️ best fighter <b className="text-foreground">{pick.fighter}</b></span>
              )}
            </div>
            <div className="flex flex-wrap gap-2">
              {pets.map((name) => {
                const tag = name === pick.hunter ? '🏹' : name === pick.fighter ? '⚔️' : null;
                return (
                  <a key={name} href="#pet-stats" title={name} className="group flex w-16 flex-col items-center gap-1 text-center">
                    <div className="relative transition-transform group-hover:-translate-y-0.5">
                      <GameIcon image={{ pet: name }} quality={t} size="lg" fallback="🐾" />
                      {tag && <span className="absolute -right-1 -top-1 text-sm drop-shadow">{tag}</span>}
                    </div>
                    <span className="w-full truncate text-[10px] text-muted-foreground group-hover:text-foreground">{name}</span>
                  </a>
                );
              })}
            </div>
          </div>
        );
      })}
    </div>
  );
}
