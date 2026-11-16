import type { PageStatus, SeoScore, SitemapPage } from './types';

const STATUS_LABEL: Record<PageStatus, string> = {
  published: 'Published',
  draft: 'Draft',
  'unpublished-change': 'Unpublished change',
};

const SEO_LABEL: Record<SeoScore, string> = {
  good: 'Good',
  warn: 'Needs work',
  poor: 'Poor',
};

const SEO_DOT: Record<SeoScore, string> = {
  good: 'smd-dot-good',
  warn: 'smd-dot-warn',
  poor: 'smd-dot-poor',
};

function formatDate(iso?: string): string {
  if (!iso) return '—';
  // Fixed-format, locale-independent so tests/screens are stable.
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const months = [
    'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
    'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
  ];
  return `${months[d.getUTCMonth()]} ${d.getUTCDate()}, ${d.getUTCFullYear()}`;
}

interface Props {
  page: SitemapPage | null;
  onClose: () => void;
}

/** Slide-in side panel showing details for the clicked page. */
export function PageInfoPanel({ page, onClose }: Props) {
  return (
    <aside
      className={`smd-panel${page ? ' is-open' : ''}`}
      aria-hidden={!page}
      aria-label="Page information"
    >
      {page && (
        <div className="smd-panel-inner">
          <header className="smd-panel-head">
            <div>
              <div className="smd-panel-title">{page.title}</div>
              <div className="smd-panel-slug">{page.path}</div>
            </div>
            <button
              type="button"
              className="smd-panel-close"
              onClick={onClose}
              aria-label="Close panel"
            >
              ×
            </button>
          </header>

          <div className="smd-panel-row">
            <span className={`smd-pill smd-pill-${page.status}`}>
              {STATUS_LABEL[page.status]}
            </span>
          </div>

          <dl className="smd-panel-grid">
            <dt>Languages</dt>
            <dd>
              <div className="smd-langchips">
                {page.languages.map((l) => (
                  <span key={l} className="smd-langchip">
                    {l}
                  </span>
                ))}
              </div>
            </dd>

            <dt>Last edited</dt>
            <dd>
              {page.lastEditedBy ? `${page.lastEditedBy} · ` : ''}
              {formatDate(page.lastEditedAt)}
            </dd>

            <dt>SEO</dt>
            <dd>
              {page.seoScore ? (
                <span className="smd-seo">
                  <span
                    className={`smd-dot ${SEO_DOT[page.seoScore]}`}
                    aria-hidden
                  />
                  {SEO_LABEL[page.seoScore]}
                </span>
              ) : (
                '—'
              )}
            </dd>

            <dt>Words</dt>
            <dd>{page.wordCount ?? '—'}</dd>

            <dt>Meta title</dt>
            <dd className="smd-panel-meta">{page.metaTitle ?? '—'}</dd>

            <dt>Meta description</dt>
            <dd className="smd-panel-meta">{page.metaDescription ?? '—'}</dd>
          </dl>

          <footer className="smd-panel-actions">
            <a className="smd-btn smd-btn-primary" href={`/editor${page.path}`}>
              Open in editor
            </a>
            <a
              className="smd-btn"
              href={page.path}
              target="_blank"
              rel="noreferrer"
            >
              View live
            </a>
          </footer>
        </div>
      )}
    </aside>
  );
}
