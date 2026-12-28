'use client';

// In-game images by name for guide pages (/api/guide/images). Module cache + batching: every
// component asks for the names it needs, requests in the same tick go out as one fetch.

import { useEffect, useSyncExternalStore } from 'react';

export type GameImageRef = { item: string } | { pet: string };

const items = new Map<string, string | null>(); // null = asked, none found
const pets = new Map<string, string | null>();
let petsState: 'idle' | 'loading' | 'done' = 'idle';
const queued = new Set<string>();
let wantPets = false;
let timer: ReturnType<typeof setTimeout> | null = null;
let version = 0;
const listeners = new Set<() => void>();
const emit = () => {
  version++;
  listeners.forEach((l) => l());
};

function flush() {
  timer = null;
  const names = Array.from(queued);
  queued.clear();
  const p = wantPets && petsState === 'idle';
  wantPets = false;
  if (!names.length && !p) return;
  if (p) petsState = 'loading';
  names.forEach((n) => items.set(n, null));
  const qs = new URLSearchParams();
  if (names.length) qs.set('items', names.join(','));
  if (p) qs.set('pets', '1');
  fetch(`/api/guide/images?${qs}`)
    .then((r) => (r.ok ? r.json() : { items: {}, pets: {} }))
    .then((j: { items: Record<string, string>; pets: Record<string, string> }) => {
      for (const [k, v] of Object.entries(j.items ?? {})) items.set(k, v);
      if (p) {
        for (const [k, v] of Object.entries(j.pets ?? {})) pets.set(k, v);
        petsState = 'done';
      }
      emit();
    })
    .catch(() => {
      if (p) petsState = 'idle';
    });
}

function request(refs: GameImageRef[]) {
  for (const r of refs) {
    if ('item' in r) {
      const k = r.item.toLowerCase();
      if (!items.has(k)) queued.add(k);
    } else if (petsState === 'idle') wantPets = true;
  }
  if ((queued.size || wantPets) && !timer) timer = setTimeout(flush, 0);
}

export function imageOf(ref: GameImageRef): string | null {
  return 'item' in ref ? items.get(ref.item.toLowerCase()) ?? null : pets.get(ref.pet.toLowerCase()) ?? null;
}

/** Re-renders when images arrive. Pass the refs this component shows; read them with `imageOf`. */
export function useGameImages(refs: GameImageRef[]) {
  const key = refs.map((r) => ('item' in r ? `i:${r.item}` : `p:${r.pet}`)).join('|');
  useEffect(() => {
    request(refs);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return useSyncExternalStore(
    (l) => (listeners.add(l), () => listeners.delete(l)),
    () => version,
    () => 0
  );
}
