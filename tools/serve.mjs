// 박제관 사이트(docs/)를 이 PC에서 미리 보기: node tools/serve.mjs [포트]
// 실제 사이트처럼 /bakje/ 아래에서 열린다(http://127.0.0.1:<포트>/bakje/).
// 가짜 서버(2026-11-24 정기결제 P10): 주소에 ?mock=… 이 있을 때만 돌려주는 index.html(추억앨범 /bakje/ · 운영자 앱 /bakje/ops/)의
//  첫 <script 앞에 <script src="/bakje/mock.js"> 를 끼운다. /bakje/mock.js = tools/preview-mock.js(올리는 파일 아님 — 실제 서버에 아무것도 보내지 않음).
//  올리는 app.js·ops.js 는 가짜를 모른다(이 미리 보기에서만 끼움).
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(HERE, '..', 'docs');
const MOCK = path.join(HERE, 'preview-mock.js');
const MOCK_PAGES = new Set(['/index.html', '/ops/index.html']);
const PORT = Number(process.argv[2] || 5320);
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json', '.webmanifest': 'application/manifest+json' };

http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  let p = decodeURIComponent(url.pathname);
  if (p === '/' ) { res.writeHead(302, { Location: '/bakje/' }); return res.end(); }
  if (!p.startsWith('/bakje/')) { res.writeHead(404); return res.end('not found'); }
  p = p.slice('/bakje'.length);
  if (p.endsWith('/')) p += 'index.html';
  const file = p === '/mock.js' ? MOCK : path.join(ROOT, p);
  if (file !== MOCK && !file.startsWith(ROOT)) { res.writeHead(403); return res.end(); }
  const mock = url.searchParams.has('mock') && MOCK_PAGES.has(p);
  fs.readFile(file, (err, buf) => {
    if (err) { res.writeHead(404); return res.end('not found'); }
    if (mock) buf = Buffer.from(String(buf).replace('<script', '<script src="/bakje/mock.js"></script>\n<script'));
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
    res.end(buf);
  });
}).listen(PORT, '127.0.0.1', () => console.log(`박제관 미리 보기: http://127.0.0.1:${PORT}/bakje/`));
