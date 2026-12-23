import { CAREER_KEY } from '../storageKeys';
import { coerceCareer, type Career } from '../career/model';

export function loadCareer(): Career | null {
  try {
    const raw = localStorage.getItem(CAREER_KEY);
    return raw ? coerceCareer(JSON.parse(raw)) : null;
  } catch {
    return null;
  }
}

/** null deletes the career. False when the browser refused to keep it. */
export function saveCareer(c: Career | null): boolean {
  try {
    if (c) localStorage.setItem(CAREER_KEY, JSON.stringify(c));
    else localStorage.removeItem(CAREER_KEY);
    return true;
  } catch {
    return false;
  }
}
