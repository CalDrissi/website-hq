# Website HQ — decisions log

## CMS

Keystatic has been removed from the product surface (the `keystatic()` Astro
integration is no longer registered, so `/keystatic` and `/api/keystatic/*` are
gone). Two reasons:

1. **It was broken in production.** Keystatic's `local` storage mode writes to
   the filesystem, which doesn't exist on Cloudflare Workers — `/api/keystatic/tree`
   returned a 500 on the deployed app.
2. **It wasn't wired to the product.** It edited *this* HQ repo's `src/content/*`,
   not the content of the managed sites — 0% of the actual use case.

What stays: `keystatic.config.ts` and `src/content/*` remain in the repo
(harmless, unused by the app surface) so the schema work isn't lost.

What's next: per-managed-site content editing will be built on the git-commit
flow — the HQ app edits a managed site's content files through its connected
repo (GitLab/GitHub API commits on the site's branch), the same channel the
sitemap endpoint already reads from.
