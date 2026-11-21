// /api/notifications — the in-app notification feed (all signed-in roles).
//
//   GET  → { notifications, unread } (newest first, capped at 200 server-side)
//   POST { action: 'mark-read', id }  → mark one read
//   POST { action: 'mark-all-read' }  → mark everything read
//
// Events are only ever CREATED server-side by the real hooks (capture, status
// refresh, site/user/connection mutations) — this route never fabricates one.
// Auth: gated by src/middleware.ts like every /api route.
import type { APIRoute } from 'astro';
import { getEnv } from '../../lib/env';
import {
  listNotifications,
  unreadCount,
  markNotificationRead,
  markAllNotificationsRead,
} from '../../lib/notifications';

export const prerender = false;

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

export const GET: APIRoute = async () => {
  const env = await getEnv();
  const notifications = await listNotifications(env.DATA);
  return json({ notifications, unread: unreadCount(notifications) });
};

export const POST: APIRoute = async ({ request }) => {
  const env = await getEnv();
  let body: { action?: unknown; id?: unknown };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return json({ error: 'Invalid JSON body.' }, 400);
  }

  if (body.action === 'mark-all-read') {
    const changed = await markAllNotificationsRead(env.DATA);
    return json({ ok: true, changed });
  }
  if (body.action === 'mark-read') {
    const id = typeof body.id === 'string' ? body.id : '';
    if (!id) return json({ error: 'id is required for mark-read.' }, 400);
    const found = await markNotificationRead(env.DATA, id);
    if (!found) return json({ error: 'Notification not found.' }, 404);
    return json({ ok: true });
  }
  return json({ error: 'action must be "mark-read" or "mark-all-read".' }, 400);
};
