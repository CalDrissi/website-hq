import type { Edge, Node } from 'reactflow';
import { MarkerType, Position } from 'reactflow';
import type { LayoutDirection, Sitemap, SitemapPage } from './types';

/** Node box footprint used for both layout spacing and the custom node CSS. */
export const NODE_W = 216;
export const NODE_H = 76;
const GAP_CROSS = 32; // between siblings
const GAP_DEPTH = 72; // between tree levels

export interface PageNodeData {
  page: SitemapPage;
  selected: boolean;
  direction: LayoutDirection;
}

/**
 * Compact deterministic tidy-tree layout.
 *
 * No dagre/elk dependency: a sitemap is a tree, so leaves are placed on a single
 * cross-axis cursor and each parent is centred over its children. Output is
 * stable for a given input (good for tests and for not jittering on re-render).
 */
export function layoutSitemap(
  sitemap: Sitemap,
  direction: LayoutDirection = 'TB',
): { nodes: Node<PageNodeData>[]; edges: Edge[] } {
  const byId = new Map(sitemap.pages.map((p) => [p.id, p]));
  const childrenOf = new Map<string, string[]>();
  const roots: string[] = [];

  for (const p of sitemap.pages) {
    if (p.parentId && byId.has(p.parentId)) {
      const list = childrenOf.get(p.parentId) ?? [];
      list.push(p.id);
      childrenOf.set(p.parentId, list);
    } else {
      roots.push(p.id);
    }
  }

  const coord = new Map<string, { cross: number; depth: number }>();
  let cursor = 0;
  const stepCross = NODE_W + GAP_CROSS;
  const stepDepth = NODE_H + GAP_DEPTH;

  const place = (id: string, depth: number): number => {
    const kids = childrenOf.get(id) ?? [];
    let cross: number;
    if (kids.length === 0) {
      cross = cursor * stepCross;
      cursor += 1;
    } else {
      const positions = kids.map((k) => place(k, depth + 1));
      cross = (positions[0] + positions[positions.length - 1]) / 2;
    }
    coord.set(id, { cross, depth });
    return cross;
  };

  for (const r of roots) place(r, 0);

  const isTB = direction === 'TB';

  const nodes: Node<PageNodeData>[] = sitemap.pages
    .filter((p) => coord.has(p.id))
    .map((p) => {
      const { cross, depth } = coord.get(p.id)!;
      const depthPx = depth * stepDepth;
      return {
        id: p.id,
        type: 'page',
        position: isTB ? { x: cross, y: depthPx } : { x: depthPx, y: cross },
        data: { page: p, selected: false, direction },
        sourcePosition: isTB ? Position.Bottom : Position.Right,
        targetPosition: isTB ? Position.Top : Position.Left,
      };
    });

  const edges: Edge[] = sitemap.pages
    .filter((p) => p.parentId && byId.has(p.parentId))
    .map((p) => ({
      id: `${p.parentId}->${p.id}`,
      source: p.parentId as string,
      target: p.id,
      type: 'smoothstep',
      markerEnd: { type: MarkerType.ArrowClosed, width: 14, height: 14 },
    }));

  return { nodes, edges };
}
