import { memo } from 'react';
import { Handle, Position, type NodeProps } from 'reactflow';
import type { PageNodeData } from './layout';
import type { PageStatus, SeoScore } from './types';

const STATUS_LABEL: Record<PageStatus, string> = {
  published: 'Published',
  draft: 'Draft',
  'unpublished-change': 'Unpublished change',
};

const SEO_DOT: Record<SeoScore, string> = {
  good: 'smd-dot-good',
  warn: 'smd-dot-warn',
  poor: 'smd-dot-poor',
};

/** Custom React Flow node rendering one page as an Astryx card. */
function PageNodeImpl({ data }: NodeProps<PageNodeData>) {
  const { page, selected, direction } = data;
  const vertical = direction === 'TB';

  return (
    <div className={`smd-node${selected ? ' is-selected' : ''}`}>
      <Handle
        type="target"
        position={vertical ? Position.Top : Position.Left}
        className="smd-handle"
      />
      <div className="smd-node-head">
        <span className="smd-node-title" title={page.title}>
          {page.title}
        </span>
        {page.seoScore && (
          <span className={`smd-dot ${SEO_DOT[page.seoScore]}`} aria-hidden />
        )}
      </div>
      <div className="smd-node-slug">{page.path}</div>
      <div className="smd-node-foot">
        <span className={`smd-pill smd-pill-${page.status}`}>
          {STATUS_LABEL[page.status]}
        </span>
        <span className="smd-node-langs">{page.languages.join(' · ')}</span>
      </div>
      <Handle
        type="source"
        position={vertical ? Position.Bottom : Position.Right}
        className="smd-handle"
      />
    </div>
  );
}

export const PageNode = memo(PageNodeImpl);
