import qrcode from 'qrcode-generator';
import { useMemo } from 'react';
import type { Song } from '../../../shared/types.ts';

/** The wordmark: CHRISTMAS on a tilted sticker, KARAOKE underneath, and a microphone in a Santa hat. */
export function Logo({ className }: { className?: string }) {
  return (
    <svg className={`logo ${className ?? ''}`} viewBox="0 0 576 220" role="img" aria-label="Christmas Karaoke">
      <g transform="rotate(-4 170 60)">
        <rect x="14" y="20" width="338" height="78" fill="#FF3DA5" stroke="#1B0E0E" strokeWidth="6" />
        <text x="28" y="80" className="logo-xmas" fill="#1B0E0E" textLength="310" lengthAdjust="spacingAndGlyphs">CHRISTMAS</text>
      </g>
      <text x="8" y="204" className="logo-main" textLength="432" lengthAdjust="spacingAndGlyphs">KARAOKE</text>
      <g transform="translate(500 86) rotate(15)" stroke="#1B0E0E" strokeWidth="6" strokeLinejoin="round">
        <path d="M-17 34 L17 34 L9 118 L-9 118 Z" fill="#19D3F3" />
        <circle r="38" fill="#FFC83D" />
        <path d="M-34 -10 H34 M-37 8 H37 M-14 -34 V35 M12 -35 V36" fill="none" strokeWidth="4" />
        <rect x="-27" y="30" width="54" height="15" fill="#fff" />
        <path className="logo-hat" d="M-34 -28 C-26 -74 14 -88 48 -60 C28 -62 18 -52 26 -28 Z" fill="#FF3B4E" strokeWidth="5" />
        <circle cx="50" cy="-56" r="11" fill="#fff" strokeWidth="5" />
        <rect x="-44" y="-36" width="82" height="18" rx="9" fill="#fff" strokeWidth="5" />
      </g>
    </svg>
  );
}

/** A crisp QR code at any size. */
export function QR({ text, className }: { text: string; className?: string }) {
  const { d, n } = useMemo(() => {
    const qr = qrcode(0, 'M');
    qr.addData(text);
    qr.make();
    const count = qr.getModuleCount();
    let path = '';
    for (let r = 0; r < count; r++) for (let c = 0; c < count; c++) if (qr.isDark(r, c)) path += `M${c + 3} ${r + 3}h1v1h-1z`;
    return { d: path, n: count + 6 };
  }, [text]);
  return <svg className={`qr ${className ?? ''}`} viewBox={`0 0 ${n} ${n}`} shapeRendering="crispEdges" role="img" aria-label={`QR code for ${text}`}><path d={d} /></svg>;
}

export function Art({ song, size }: { song: Song; size: number }) {
  return (
    <span className="art" style={{ width: size, height: size, fontSize: size * 0.5 }} aria-hidden>
      {song.art ? <img src={song.art} alt="" loading="lazy" /> : '♪'}
    </span>
  );
}

export const shortUrl = (u: string) => u.replace(/^https?:\/\//, '');
export function waitWords(sec: number | null): string {
  if (sec === null) return '';
  const m = Math.round(sec / 60);
  if (m < 2) return 'any minute';
  if (m < 60) return `about ${m} min`;
  const h = Math.floor(m / 60);
  const rest = Math.round((m % 60) / 15) * 15;
  return rest === 0 ? `about ${h} hr` : rest === 60 ? `about ${h + 1} hr` : `about ${h} hr ${rest}`;
}
export const ordinal = (n: number) => `${n}${n % 100 > 10 && n % 100 < 14 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] ?? 'th'}`;
