import { useEffect, useState } from 'react';

/**
 * HydrationProbe — foundation smoke test ONLY.
 *
 * A tiny React island proving client hydration works end-to-end on the
 * Cloudflare target. Real shared components are owned by the `ui-primitives`
 * agent; this can be deleted once a real island exists.
 */
export default function HydrationProbe() {
  const [hydrated, setHydrated] = useState(false);
  useEffect(() => setHydrated(true), []);

  return (
    <span
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: 8,
        fontSize: 13,
        fontWeight: 600,
        padding: '4px 10px',
        borderRadius: 'var(--ax-r-inner)',
        background: hydrated ? 'var(--ax-success-muted)' : 'var(--ax-warning-muted)',
        color: hydrated ? 'var(--ax-success)' : 'var(--ax-on-warning)',
      }}
    >
      <span
        aria-hidden="true"
        style={{
          width: 8,
          height: 8,
          borderRadius: '50%',
          background: hydrated ? 'var(--ax-success)' : 'var(--ax-warning)',
        }}
      />
      {hydrated ? 'React island hydrated' : 'Awaiting hydration…'}
    </span>
  );
}
