import { useCallback, useEffect, useMemo, useState } from 'react';
import ReactFlow, {
  Background,
  BackgroundVariant,
  Controls,
  MiniMap,
  ReactFlowProvider,
  useEdgesState,
  useNodesState,
  type Node,
  type NodeMouseHandler,
} from 'reactflow';
import 'reactflow/dist/style.css';
import './tokens.css';
import './SitemapDiagram.css';

import { layoutSitemap, type PageNodeData } from './layout';
import { PageNode } from './PageNode';
import { PageInfoPanel } from './PageInfoPanel';
import { loadSitemap } from './stub-data';
import type { LayoutDirection, Sitemap, SitemapPage } from './types';
import type { RepoRef } from '../lib/repo-urls';

export interface SitemapDiagramProps {
  /** Pre-loaded sitemap. Provide this OR `src`. */
  sitemap?: Sitemap;
  /** URL to fetch a sitemap JSON from (e.g. sitemap-engine output). */
  src?: string;
  /** Tree growth direction. Default 'TB' (top→bottom). */
  direction?: LayoutDirection;
  /** Called when a page node is selected (in addition to opening the panel). */
  onSelectPage?: (page: SitemapPage | null) => void;
  /** Site slug — lets the info panel offer the real "Edit page" action. */
  siteSlug?: string;
  /** Connected repo — lets the info panel link to the source file on the provider. */
  repo?: RepoRef | null;
}

const nodeTypes = { page: PageNode };

function SitemapDiagramInner({
  sitemap,
  src,
  direction = 'TB',
  onSelectPage,
  siteSlug,
  repo,
}: SitemapDiagramProps) {
  const [loaded, setLoaded] = useState<Sitemap | null>(sitemap ?? null);
  const [error, setError] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);

  // Fetch from `src` when no inline sitemap is provided.
  useEffect(() => {
    if (sitemap) {
      setLoaded(sitemap);
      return;
    }
    if (!src) return;
    let cancelled = false;
    loadSitemap(src)
      .then((s) => {
        if (cancelled) return;
        setError(null);
        setLoaded(s);
      })
      .catch((e) => {
        if (cancelled) return;
        setError(e instanceof Error ? e.message : String(e));
      });
    return () => {
      cancelled = true;
    };
  }, [sitemap, src]);

  const { nodes: initialNodes, edges: initialEdges } = useMemo(
    () =>
      loaded
        ? layoutSitemap(loaded, direction)
        : { nodes: [] as Node<PageNodeData>[], edges: [] },
    [loaded, direction],
  );

  const [nodes, setNodes, onNodesChange] =
    useNodesState<PageNodeData>(initialNodes);
  const [edges, setEdges, onEdgesChange] = useEdgesState(initialEdges);

  // Re-sync when data/direction change.
  useEffect(() => {
    setNodes(initialNodes);
    setEdges(initialEdges);
    setSelectedId(null);
  }, [initialNodes, initialEdges, setNodes, setEdges]);

  // Reflect selection into node data so the custom node can highlight itself.
  useEffect(() => {
    setNodes((ns) =>
      ns.map((n) =>
        n.data.selected === (n.id === selectedId)
          ? n
          : { ...n, data: { ...n.data, selected: n.id === selectedId } },
      ),
    );
  }, [selectedId, setNodes]);

  const selectedPage = useMemo<SitemapPage | null>(() => {
    if (!loaded || !selectedId) return null;
    return loaded.pages.find((p) => p.id === selectedId) ?? null;
  }, [loaded, selectedId]);

  const handleNodeClick: NodeMouseHandler = useCallback(
    (_evt, node) => {
      setSelectedId(node.id);
      onSelectPage?.(
        loaded?.pages.find((p) => p.id === node.id) ?? null,
      );
    },
    [loaded, onSelectPage],
  );

  const handlePaneClick = useCallback(() => {
    setSelectedId(null);
    onSelectPage?.(null);
  }, [onSelectPage]);

  const closePanel = useCallback(() => {
    setSelectedId(null);
    onSelectPage?.(null);
  }, [onSelectPage]);

  if (error) {
    return <div className="smd-error">Could not load sitemap: {error}</div>;
  }

  // Real empty tree (the sitemap loaded fine but has zero pages) — distinct
  // from an error: show an honest empty-state message, not a blank canvas.
  if (loaded && loaded.pages.length === 0) {
    return (
      <div className="smd-empty">
        No pages found for this site yet — the connected repo has no routes to map.
      </div>
    );
  }

  return (
    <div className="smd-root">
      <ReactFlow
        nodes={nodes}
        edges={edges}
        nodeTypes={nodeTypes}
        onNodesChange={onNodesChange}
        onEdgesChange={onEdgesChange}
        onNodeClick={handleNodeClick}
        onPaneClick={handlePaneClick}
        fitView
        fitViewOptions={{ padding: 0.2 }}
        minZoom={0.2}
        maxZoom={2}
        proOptions={{ hideAttribution: true }}
      >
        <Background variant={BackgroundVariant.Dots} gap={22} size={1} />
        <Controls showInteractive={false} />
        <MiniMap
          pannable
          zoomable
          nodeColor="var(--ax-accent-muted)"
          maskColor="rgba(0,0,0,0.04)"
        />
      </ReactFlow>
      <PageInfoPanel
        page={selectedPage}
        onClose={closePanel}
        siteSlug={siteSlug}
        repo={repo}
      />
    </div>
  );
}

/** Interactive sitemap diagram island. Wrap in its own ReactFlowProvider so it
 * can be embedded anywhere (including multiple instances on one page). */
export function SitemapDiagram(props: SitemapDiagramProps) {
  return (
    <ReactFlowProvider>
      <SitemapDiagramInner {...props} />
    </ReactFlowProvider>
  );
}

export default SitemapDiagram;
