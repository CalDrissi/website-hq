// Local stub app that implements the E2E Selector Contract (docs/SELECTOR-CONTRACT.md).
// Stands in for fleet-ui + site-dashboard-ui + sitemap-diagram until those are merged,
// so the journey suite is runnable today. Zero dependencies — plain node:http.
//
// Routes:
//   GET /              -> fleet overview (grid of site cards)
//   GET /sites/:id     -> site dashboard with the sitemap diagram island
//   GET /healthz       -> 200 "ok" (used by Playwright webServer readiness)
import { createServer } from 'node:http'
import { readFileSync } from 'node:fs'

const fleet = JSON.parse(
  readFileSync(new URL('../tests/fixtures/fleet.json', import.meta.url), 'utf8'),
)
const SITES = fleet.sites
const PORT = Number(process.env.STUB_PORT ?? process.env.PORT ?? 4317)

const esc = (s) =>
  String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))

const STATUS_LABEL = { green: 'Healthy', amber: 'Needs attention', red: 'Down' }

const STYLE = /* css */ `
  :root {
    --ax-bg:#f2f2f2; --ax-surface:#fff; --ax-text:#0a0a0a; --ax-text-2:#4d4d4d; --ax-text-3:#8c8c8c;
    --ax-border:rgba(0,0,0,.14); --ax-border-em:#d9d9d9; --ax-hover:rgba(0,0,0,.05); --ax-accent:#1a1a1a;
    --ax-success:#198100; --ax-warning:#ffce2f; --ax-error:#c9303a;
    --ax-r-box:12px; --ax-r-el:10px; --ax-r-inner:6px;
    --ax-shadow-low:0 2px 4px rgba(0,0,0,.05),0 4px 8px rgba(0,0,0,.10);
  }
  *{box-sizing:border-box}
  body{font-family:Figtree,-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;
       font-size:14px;margin:0;background:var(--ax-bg);color:var(--ax-text);-webkit-font-smoothing:antialiased}
  a{color:inherit;text-decoration:none}
  .wrap{max-width:1080px;margin:0 auto;padding:32px 24px}
  h1{font-size:22px;font-weight:600;margin:0 0 4px}
  .sub{color:var(--ax-text-2);margin:0 0 24px}
  .grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(300px,1fr));gap:16px}
  .card{background:var(--ax-surface);border:1px solid var(--ax-border);border-radius:var(--ax-r-box);
        padding:18px;cursor:pointer;box-shadow:var(--ax-shadow-low);transition:transform .08s,box-shadow .08s}
  .card:hover{transform:translateY(-2px)}
  .card:focus-visible{outline:2px solid var(--ax-accent);outline-offset:2px}
  .title{display:flex;align-items:center;gap:8px;font-weight:600;font-size:15px}
  .dot{width:9px;height:9px;border-radius:50%;flex:0 0 auto}
  .dot.green{background:var(--ax-success)} .dot.amber{background:var(--ax-warning)} .dot.red{background:var(--ax-error)}
  .url{color:var(--ax-text-3);margin-top:6px;font-size:13px}
  .back{color:var(--ax-text-2);display:inline-block;margin-bottom:16px}
  .panelgrid{display:grid;grid-template-columns:1fr 320px;gap:20px;align-items:start}
  .island{background:var(--ax-surface);border:1px solid var(--ax-border);border-radius:var(--ax-r-box);
          padding:20px;min-height:360px;box-shadow:var(--ax-shadow-low)}
  .tree{list-style:none;margin:0;padding:0}
  .tree ul{list-style:none;margin:0;padding-left:20px;border-left:1px solid var(--ax-border-em)}
  .tree li{margin:6px 0}
  .node{display:inline-flex;align-items:center;gap:8px;background:var(--ax-surface);border:1px solid var(--ax-border-em);
        border-radius:var(--ax-r-el);padding:7px 12px;cursor:pointer;font:inherit;color:inherit}
  .node:hover{background:var(--ax-hover)}
  .node[aria-pressed="true"]{border-color:var(--ax-accent);box-shadow:0 0 0 1px var(--ax-accent)}
  .node:focus-visible{outline:2px solid var(--ax-accent);outline-offset:2px}
  .infopanel{background:var(--ax-surface);border:1px solid var(--ax-border);border-radius:var(--ax-r-box);padding:18px;
             box-shadow:var(--ax-shadow-low);position:sticky;top:24px}
  .infopanel[hidden]{display:none}
  .infopanel h3{margin:0 0 2px;font-size:16px}
  .infopanel .path{color:var(--ax-text-3);font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:12px;margin-bottom:14px}
  .kv{display:flex;justify-content:space-between;padding:7px 0;border-top:1px solid var(--ax-border)}
  .kv span:first-child{color:var(--ax-text-2)}
  .close{margin-top:16px;border:1px solid var(--ax-border-em);background:var(--ax-surface);border-radius:var(--ax-r-inner);
         padding:7px 12px;cursor:pointer;font:inherit}
  .close:hover{background:var(--ax-hover)}
`

function fleetPage() {
  const cards = SITES.map(
    (s) => /* html */ `
    <a class="card" data-testid="site-card" data-site-id="${esc(s.id)}" href="/sites/${esc(s.id)}">
      <div class="title">
        <span class="dot ${esc(s.status)}" data-testid="site-card-status" data-status="${esc(s.status)}"
              title="${esc(STATUS_LABEL[s.status] ?? s.status)}"></span>
        <span data-testid="site-card-name">${esc(s.name)}</span>
      </div>
      <div class="url" data-testid="site-card-url">${esc(s.url)}</div>
    </a>`,
  ).join('')
  return page(
    'All sites — Website HQ',
    /* html */ `
    <div class="wrap">
      <h1>All sites</h1>
      <p class="sub">${SITES.length} sites in the fleet</p>
      <div class="grid" data-testid="fleet">${cards}</div>
    </div>`,
  )
}

function renderNode(node) {
  const kids = node.children?.length
    ? `<ul>${node.children.map((c) => `<li>${renderNode(c)}</li>`).join('')}</ul>`
    : ''
  return /* html */ `
    <button type="button" class="node" data-testid="sitemap-node"
            data-node-id="${esc(node.id)}" data-node-path="${esc(node.path)}"
            data-node-label="${esc(node.label)}" aria-pressed="false">
      ${esc(node.label)}
    </button>${kids}`
}

function dashboardPage(site) {
  return page(
    `${site.name} — Website HQ`,
    /* html */ `
    <div class="wrap" data-testid="site-dashboard">
      <a class="back" href="/">&larr; All sites</a>
      <h1 data-testid="site-title">${esc(site.name)}</h1>
      <p class="sub" data-testid="site-url">${esc(site.url)}</p>
      <div class="panelgrid">
        <div class="island" data-testid="sitemap-diagram">
          <ul class="tree"><li>${renderNode(site.sitemap)}</li></ul>
        </div>
        <aside class="infopanel" data-testid="sitemap-info-panel" hidden aria-live="polite">
          <h3 data-testid="info-panel-title"></h3>
          <div class="path" data-testid="info-panel-path"></div>
          <div class="kv"><span>Node ID</span><span data-testid="info-panel-id"></span></div>
          <div class="kv"><span>Path</span><span data-testid="info-panel-path-value"></span></div>
          <button type="button" class="close" data-testid="info-panel-close">Close</button>
        </aside>
      </div>
    </div>
    <script>${DASHBOARD_JS}</script>`,
  )
}

const DASHBOARD_JS = /* js */ `
  (function () {
    var panel = document.querySelector('[data-testid="sitemap-info-panel"]');
    var title = panel.querySelector('[data-testid="info-panel-title"]');
    var path = panel.querySelector('[data-testid="info-panel-path"]');
    var pathVal = panel.querySelector('[data-testid="info-panel-path-value"]');
    var idVal = panel.querySelector('[data-testid="info-panel-id"]');
    var nodes = Array.prototype.slice.call(document.querySelectorAll('[data-testid="sitemap-node"]'));
    function select(node) {
      nodes.forEach(function (n) { n.setAttribute('aria-pressed', String(n === node)); });
      title.textContent = node.getAttribute('data-node-label');
      path.textContent = node.getAttribute('data-node-path');
      pathVal.textContent = node.getAttribute('data-node-path');
      idVal.textContent = node.getAttribute('data-node-id');
      panel.hidden = false;
    }
    nodes.forEach(function (n) { n.addEventListener('click', function () { select(n); }); });
    panel.querySelector('[data-testid="info-panel-close"]').addEventListener('click', function () {
      panel.hidden = true;
      nodes.forEach(function (n) { n.setAttribute('aria-pressed', 'false'); });
    });
  })();
`

function page(titleText, body) {
  return /* html */ `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(titleText)}</title>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link href="https://fonts.googleapis.com/css2?family=Figtree:wght@400;500;600;700&display=swap" rel="stylesheet">
<style>${STYLE}</style></head><body>${body}</body></html>`
}

const server = createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost')
  const send = (code, type, body) => {
    res.writeHead(code, { 'content-type': type })
    res.end(body)
  }
  if (url.pathname === '/healthz') return send(200, 'text/plain', 'ok')
  if (url.pathname === '/') return send(200, 'text/html; charset=utf-8', fleetPage())
  const m = url.pathname.match(/^\/sites\/([^/]+)\/?$/)
  if (m) {
    const site = SITES.find((s) => s.id === decodeURIComponent(m[1]))
    if (site) return send(200, 'text/html; charset=utf-8', dashboardPage(site))
    return send(404, 'text/html; charset=utf-8', page('Not found', '<div class="wrap"><h1>Site not found</h1></div>'))
  }
  return send(404, 'text/plain', 'not found')
})

server.listen(PORT, () => {
  // eslint-disable-next-line no-console
  console.log(`[stub] Website HQ stub listening on http://localhost:${PORT}`)
})
