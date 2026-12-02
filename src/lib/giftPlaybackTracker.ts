/**
 * Session-persistent tracker of gift animation event IDs already played or
 * hydrated on room entry. Ensures gifts play strictly once for active room
 * participants and NEVER replay when a user leaves and re-enters the same room
 * or joins a room after gifts were already sent.
 */

const STORAGE_KEY = 'pp_played_gift_events_v1';
const MAX_TRACKED_KEYS = 600;

const memoryPlayedKeys = new Set<string>();
let hydratedFromStorage = false;

function hydrateOnce() {
  if (hydratedFromStorage) return;
  hydratedFromStorage = true;
  if (typeof window === 'undefined') return;
  try {
    const raw = window.sessionStorage.getItem(STORAGE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      for (const item of parsed) {
        if (typeof item === 'string' && item) {
          memoryPlayedKeys.add(item);
        }
      }
    }
  } catch {
    // Ignore storage access errors (private browsing / restricted storage)
  }
}

function persistToStorage() {
  if (typeof window === 'undefined') return;
  try {
    // Trim oldest entries if over cap
    if (memoryPlayedKeys.size > MAX_TRACKED_KEYS) {
      const entries = Array.from(memoryPlayedKeys);
      const keep = entries.slice(entries.length - MAX_TRACKED_KEYS);
      memoryPlayedKeys.clear();
      for (const k of keep) memoryPlayedKeys.add(k);
    }
    window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(Array.from(memoryPlayedKeys)));
  } catch {
    // Ignore quota/storage errors
  }
}

export function makeGiftEventKey(roomId: string, giftId: string): string {
  return `${String(roomId || '').trim()}::${String(giftId || '').trim()}`;
}

export function hasGiftBeenPlayed(roomId: string, giftId: string): boolean {
  if (!roomId || !giftId) return false;
  hydrateOnce();
  return memoryPlayedKeys.has(makeGiftEventKey(roomId, giftId));
}

export function markGiftPlayed(roomId: string, giftId: string): void {
  if (!roomId || !giftId) return;
  hydrateOnce();
  const key = makeGiftEventKey(roomId, giftId);
  if (memoryPlayedKeys.has(key)) return;
  memoryPlayedKeys.add(key);
  persistToStorage();
}

export function markGiftsPlayed(roomId: string, giftIds: string[]): void {
  if (!roomId || !giftIds.length) return;
  hydrateOnce();
  let changed = false;
  for (const giftId of giftIds) {
    if (!giftId) continue;
    const key = makeGiftEventKey(roomId, giftId);
    if (!memoryPlayedKeys.has(key)) {
      memoryPlayedKeys.add(key);
      changed = true;
    }
  }
  if (changed) persistToStorage();
}
