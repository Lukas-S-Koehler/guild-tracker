'use client';

// In-game item / pet image in a rarity-coloured frame. Shared by the guide pages (gear, pets, shards, overview).

import { QUALITY_RING } from '@/lib/gear-guide';
import { imageOf, useGameImages, type GameImageRef } from '@/lib/use-game-images';

const SIZE = { xs: 'h-6 w-6', sm: 'h-8 w-8', md: 'h-11 w-11', lg: 'h-16 w-16' } as const;

export default function ItemIcon({
  src,
  quality,
  alt = '',
  size = 'md',
  fallback,
}: {
  src: string | null | undefined;
  quality?: string | null;
  alt?: string;
  size?: keyof typeof SIZE;
  fallback?: string;
}) {
  const ring = QUALITY_RING[(quality ?? '').toUpperCase()] ?? 'border-border';
  return (
    <div className={`${SIZE[size]} shrink-0 rounded-md border-2 ${ring} bg-muted/40 flex items-center justify-center overflow-hidden`}>
      {src ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={src} alt={alt} loading="lazy" className="h-[85%] w-[85%] object-contain" />
      ) : (
        <span className="text-xs text-muted-foreground">{fallback ?? '?'}</span>
      )}
    </div>
  );
}

/** ItemIcon that looks its image up by name (item catalog or pet), e.g. <GameIcon image={{ pet: 'Vulpina' }} />. */
export function GameIcon({
  image,
  quality,
  size = 'md',
  fallback,
}: {
  image: GameImageRef;
  quality?: string | null;
  size?: keyof typeof SIZE;
  fallback?: string;
}) {
  useGameImages([image]);
  const name = 'item' in image ? image.item : image.pet;
  return <ItemIcon src={imageOf(image)} quality={quality} alt={name} size={size} fallback={fallback} />;
}
