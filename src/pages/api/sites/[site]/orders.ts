// /api/sites/[site]/orders — authed order management (middleware-gated).
//
//   GET                → { orders: StoredOrder[] }  (?format=csv → CSV download)
//   PATCH { id, status } → status workflow new | paid | fulfilled | cancelled
//   DELETE { id }        → remove the order permanently
import type { APIRoute } from 'astro';
import { getEnv } from '../../../../lib/env';
import { getSiteBySlug } from '../../../../lib/store';
import {
  listOrders,
  setOrderStatus,
  deleteOrder,
  ordersToCsv,
  CaptureError,
} from '../../../../lib/capture';

export const prerender = false;

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

export const GET: APIRoute = async ({ params, url }) => {
  const env = await getEnv();
  const slug = params.site ?? '';
  const site = await getSiteBySlug(env.DATA, slug);
  if (!site) return json({ error: 'Site not found.' }, 404);

  const orders = await listOrders(env.DATA, slug);
  if (url.searchParams.get('format') === 'csv') {
    return new Response(ordersToCsv(orders), {
      headers: {
        'content-type': 'text/csv; charset=utf-8',
        'content-disposition': `attachment; filename="${slug}-orders.csv"`,
      },
    });
  }
  return json({ orders });
};

export const PATCH: APIRoute = async ({ params, request }) => {
  const env = await getEnv();
  const slug = params.site ?? '';
  const site = await getSiteBySlug(env.DATA, slug);
  if (!site) return json({ error: 'Site not found.' }, 404);

  let body: { id?: unknown; status?: unknown };
  try {
    body = await request.json();
  } catch {
    return json({ error: 'Body must be valid JSON.' }, 400);
  }
  const id = typeof body.id === 'string' ? body.id : '';
  const status = typeof body.status === 'string' ? body.status : '';
  if (!id) return json({ error: 'id is required.' }, 400);

  try {
    const order = await setOrderStatus(env.DATA, slug, id, status);
    return json({ ok: true, order });
  } catch (err) {
    if (err instanceof CaptureError) return json({ error: err.message }, err.status);
    throw err;
  }
};

export const DELETE: APIRoute = async ({ params, request }) => {
  const env = await getEnv();
  const slug = params.site ?? '';
  const site = await getSiteBySlug(env.DATA, slug);
  if (!site) return json({ error: 'Site not found.' }, 404);

  let body: { id?: unknown };
  try {
    body = await request.json();
  } catch {
    return json({ error: 'Body must be valid JSON.' }, 400);
  }
  const id = typeof body.id === 'string' ? body.id : '';
  if (!id) return json({ error: 'id is required.' }, 400);

  try {
    await deleteOrder(env.DATA, slug, id);
    return json({ ok: true });
  } catch (err) {
    if (err instanceof CaptureError) return json({ error: err.message }, err.status);
    throw err;
  }
};
