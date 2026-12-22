// Two A4 pages to print: a poster for the wall and six cards for the tables, all with the same QR code.
import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import type { PublicState } from '../../../shared/types.ts';
import '../shared/base.css';
import { Logo, QR, shortUrl } from '../shared/Logo.tsx';
import './poster.css';

function Poster() {
  const [url, setUrl] = useState('');
  useEffect(() => { fetch('/api/public/state').then((r) => r.json()).then((s: PublicState) => setUrl(s.joinUrl)).catch(() => undefined); }, []);
  if (!url) return null;
  return (
    <>
      <div className="bar"><p>A poster for the wall and six cards for the tables. Print on A4 with background graphics on.</p><button onClick={() => window.print()}>Print</button></div>
      <section className="sheet poster">
        <Logo />
        <div className="frame"><b>Scan to sing</b><QR text={url} /><span>{shortUrl(url)}</span></div>
        <ol><li><b>1</b>Scan it with your phone</li><li><b>2</b>Find your song</li><li><b>3</b>Go solo or grab a partner</li></ol>
      </section>
      <section className="sheet cards">
        {Array.from({ length: 6 }, (_, i) => <div className="card" key={i}><Logo /><QR text={url} /><strong>Scan to pick your song</strong><span>{shortUrl(url)}</span></div>)}
      </section>
    </>
  );
}
createRoot(document.getElementById('root')!).render(<Poster />);
