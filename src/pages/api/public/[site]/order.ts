// PUBLIC order ingest — POST /api/public/[site]/order. See _ingest.ts.
import type { APIRoute } from 'astro';
import { handleIngestOptions, handleIngestPost, methodNotAllowed } from './_ingest';

export const prerender = false;

export const POST: APIRoute = (context) => handleIngestPost(context, 'order');
export const OPTIONS: APIRoute = (context) => handleIngestOptions(context);
export const ALL: APIRoute = () => methodNotAllowed();
