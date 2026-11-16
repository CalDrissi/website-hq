// Zero-dependency static server for the local fleet-screen stub.
//
// Serves ./index.html for every route (single-page stub). This stands in for the
// real app until app-infra + fleet-ui merge; Playwright's webServer boots it by
// default (see playwright.config.ts). Swap it out by setting E2E_WEB_SERVER to the
// real dev command, or E2E_BASE_URL to an already-running server.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT ?? 4330);
const HOST = process.env.HOST ?? '127.0.0.1';

const server = createServer(async (_req, res) => {
  try {
    const html = await readFile(join(here, 'index.html'));
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(html);
  } catch (err) {
    res.writeHead(500, { 'content-type': 'text/plain; charset=utf-8' });
    res.end(`fleet stub error: ${err?.message ?? err}`);
  }
});

server.listen(PORT, HOST, () => {
  console.log(`[e2e-stub] Website HQ fleet stub on http://${HOST}:${PORT}`);
});
