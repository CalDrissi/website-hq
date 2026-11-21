// PUBLIC lead ingest — POST /api/public/[site]/lead. See _ingest.ts.
import type { APIRoute } from 'astro';
import { handleIngestOptions, handleIngestPost, methodNotAllowed } from './_ingest';

export const prerender = false;

export const POST: APIRoute = (context) => handleIngestPost(context, 'lead');
export const OPTIONS: APIRoute = (context) => handleIngestOptions(context);
export const ALL: APIRoute = () => methodNotAllowed();
