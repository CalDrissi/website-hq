import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { SitemapDiagram } from '../sitemap';
import { stubSitemap } from '../sitemap/stub-data';
import './demo.css';

const el = document.getElementById('root');
if (!el) throw new Error('#root not found');

createRoot(el).render(
  <StrictMode>
    <div className="demo-shell">
      <header className="demo-bar">
        <span className="demo-title">Sitemap</span>
        <span className="demo-sub">{stubSitemap.siteName} · click a page</span>
      </header>
      <div className="demo-canvas">
        <SitemapDiagram sitemap={stubSitemap} />
      </div>
    </div>
  </StrictMode>,
);
