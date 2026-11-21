import type { PageStatus, SeoScore, SitemapPage } from './types';
import { editPageHref, builderPageHref, repoFileUrl, type RepoRef } from '../lib/repo-urls';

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

const KIND_LABEL: Record<NonNullable<SitemapPage['kind']>, string> = {
  page: 'Page file',
  entry: 'Content entry',
  group: 'Group (synthetic)',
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
  /** Site slug — enables the real "Edit page" action (/sites/<slug>/edit). */
  siteSlug?: string;
  /** Connected repo — enables the "Open in GitLab/GitHub ↗" source link. */
  repo?: RepoRef | null;
}

/** Slide-in side panel showing details for the clicked page. */
export function PageInfoPanel({ page, onClose, siteSlug, repo }: Props) {
  const fileUrl = page && repo ? repoFileUrl(repo, page.sourceFile) : null;
  const editHref = page ? editPageHref(siteSlug, page.sourceFile) : null;
  const builderHref = page ? builderPageHref(siteSlug, page.sourceFile) : null;
  const providerLabel = repo?.provider === 'github' ? 'GitHub' : 'GitLab';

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
            <dt>Route</dt>
            <dd className="smd-panel-meta">
              <code>{page.path}</code>
            </dd>

            {page.kind && (
              <>
                <dt>Kind</dt>
                <dd>{KIND_LABEL[page.kind]}</dd>
              </>
            )}

            <dt>Source file</dt>
            <dd className="smd-panel-meta">
              {page.sourceFile ? <code>{page.sourceFile}</code> : '—'}
            </dd>

            {page.collection && (
              <>
                <dt>Collection</dt>
                <dd>{page.collection}</dd>
              </>
            )}

            {page.languages.length > 0 && (
              <>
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
              </>
            )}

            {(page.lastEditedBy || page.lastEditedAt) && (
              <>
                <dt>Last edited</dt>
                <dd>
                  {page.lastEditedBy ? `${page.lastEditedBy} · ` : ''}
                  {formatDate(page.lastEditedAt)}
                </dd>
              </>
            )}

            {page.seoScore && (
              <>
                <dt>SEO</dt>
                <dd>
                  <span className="smd-seo">
                    <span
                      className={`smd-dot ${SEO_DOT[page.seoScore]}`}
                      aria-hidden
                    />
                    {SEO_LABEL[page.seoScore]}
                  </span>
                </dd>
              </>
            )}

            {page.wordCount != null && (
              <>
                <dt>Words</dt>
                <dd>{page.wordCount}</dd>
              </>
            )}

            {page.metaTitle && (
              <>
                <dt>Meta title</dt>
                <dd className="smd-panel-meta">{page.metaTitle}</dd>
              </>
            )}

            {page.metaDescription && (
              <>
                <dt>Meta description</dt>
                <dd className="smd-panel-meta">{page.metaDescription}</dd>
              </>
            )}
          </dl>

          {(editHref || fileUrl) ? (
            <footer className="smd-panel-actions">
              {builderHref && (
                <a className="smd-btn smd-btn-primary" href={builderHref}>
                  Open in builder
                </a>
              )}
              {editHref && (
                <a className="smd-btn" href={editHref}>
                  Edit raw
                </a>
              )}
              {fileUrl && (
                <a
                  className="smd-btn"
                  href={fileUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  Open in {providerLabel} ↗
                </a>
              )}
            </footer>
          ) : (
            <footer className="smd-panel-actions">
              <span className="smd-panel-note">
                {page.sourceFile
                  ? 'Connect the repo to edit this page.'
                  : 'Synthetic node — no source file to edit.'}
              </span>
            </footer>
          )}
        </div>
      )}
    </aside>
  );
}
