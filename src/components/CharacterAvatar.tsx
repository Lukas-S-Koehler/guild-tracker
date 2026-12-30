'use client';

/** In-game character image (members.avatar_url). Use it wherever a character is listed or picked. */
export function Avatar({ src, size = 7 }: { src: string | null | undefined; size?: 5 | 6 | 7 | 8 }) {
  const cls = { 5: 'h-5 w-5', 6: 'h-6 w-6', 7: 'h-7 w-7', 8: 'h-8 w-8' }[size];
  // eslint-disable-next-line @next/next/no-img-element
  return src ? <img src={src} alt="" loading="lazy" className={`${cls} shrink-0 object-contain`} /> : <div className={`${cls} shrink-0 rounded bg-muted`} />;
}
