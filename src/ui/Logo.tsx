/**
 * The FTCgame mark: an FTC robot seen from above, four wheels and a chassis, with a PLAY triangle
 * where its turret would be, on an amber badge. Self-contained (literal colours, one gradient) so
 * the same artwork doubles as `public/favicon.svg`, which cannot read the `--ds-*` vars. Keep the
 * two files in step, and rebuild the PNG icons with `scripts/icons.py` after a change.
 * `aria-hidden`: the name beside it is the label.
 */
export function Logo({ size = 24, radius = 7 }: { size?: number; radius?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" fill="none" aria-hidden="true">
      <defs>
        <linearGradient id="ftcgameGrad" x1="0" y1="0" x2="32" y2="32" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#ffc53d" />
          <stop offset="1" stopColor="#f0641e" />
        </linearGradient>
      </defs>
      <rect width="32" height="32" rx={radius} fill="url(#ftcgameGrad)" />
      <g fill="#1b2430">
        {/* wheels */}
        <rect x="4" y="6.5" width="4.4" height="7.6" rx="1.6" />
        <rect x="23.6" y="6.5" width="4.4" height="7.6" rx="1.6" />
        <rect x="4" y="17.9" width="4.4" height="7.6" rx="1.6" />
        <rect x="23.6" y="17.9" width="4.4" height="7.6" rx="1.6" />
        {/* chassis */}
        <rect x="9.8" y="5" width="12.4" height="22" rx="3.4" />
      </g>
      <path d="M13.2 12.2v7.6a.9.9 0 0 0 1.4.75l5.6-3.8a.9.9 0 0 0 0-1.5l-5.6-3.8a.9.9 0 0 0-1.4.75Z" fill="#ffc53d" />
    </svg>
  );
}
