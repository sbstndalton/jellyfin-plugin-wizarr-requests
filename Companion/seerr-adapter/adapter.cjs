/* A bounded HTML script injector; all API, media and asset traffic streams unchanged. */
const http = require('node:http');
const zlib = require('node:zlib');
const { pipeline, Transform } = require('node:stream');
const upstream = new URL(process.env.SEERR_UPSTREAM || 'http://127.0.0.1:5056');
if (upstream.protocol !== 'http:' || upstream.hostname !== '127.0.0.1') throw Error('Adapter upstream must be loopback HTTP');
const injection = '<script defer src="/jellyfin-handoff/config.js"></script><script defer src="/jellyfin-handoff/same-tab.js?v=1.2.1"></script>';
const MAX_HTML = 4 * 1024 * 1024;
const decoders = { gzip: zlib.createGunzip, br: zlib.createBrotliDecompress, deflate: zlib.createInflate };

// Holds a page until it is complete and puts the scripts before </body>. A page over MAX_HTML streams through unchanged.
// start(length) runs just before the first bytes leave, so a page that breaks off earlier can still become a clean 502.
function scriptInjector(start) {
  let held = [], size = 0;
  return new Transform({
    transform(chunk, _encoding, done) {
      if (!held) { done(null, chunk); return; }
      held.push(chunk); size += chunk.length;
      if (size <= MAX_HTML) { done(); return; }
      const page = Buffer.concat(held); held = null; start(); done(null, page);
    },
    flush(done) {
      if (!held) { done(); return; }
      let page = Buffer.concat(held);
      const end = page.toString('latin1').toLowerCase().lastIndexOf('</body>');
      if (end >= 0) page = Buffer.concat([page.subarray(0, end), Buffer.from(injection), page.subarray(end)]);
      start(page.length); done(null, page);
    }
  });
}

const server = http.createServer((request, response) => {
  const unavailable = () => {
    if (response.headersSent) { response.destroy(); return; }
    response.writeHead(502, { 'Content-Type': 'text/plain' }); response.end('Seerr temporarily unavailable');
  };
  const headers = { ...request.headers };
  if (headers.accept?.includes('text/html')) { headers['accept-encoding'] = 'identity'; delete headers['if-none-match']; delete headers['if-modified-since']; }
  const proxy = http.request({ hostname: upstream.hostname, port: upstream.port, path: request.url, method: request.method, headers, timeout: Number(process.env.SEERR_TIMEOUT_MS || 30000) }, remote => {
    const replyHeaders = { ...remote.headers };
    const encoding = replyHeaders['content-encoding'] || 'identity';
    const isHtml = request.method === 'GET' && remote.statusCode === 200 && /^text\/html\b/i.test(replyHeaders['content-type'] || '');
    if (!isHtml || (encoding !== 'identity' && !decoders[encoding])) {
      proxy.setTimeout(0); // live updates and media may pause; a page may not, because it is held until it is whole
      response.writeHead(remote.statusCode, replyHeaders); pipeline(remote, response, () => {}); return;
    }
    for (const name of ['transfer-encoding', 'content-encoding', 'content-length', 'etag', 'last-modified']) delete replyHeaders[name];
    replyHeaders['cache-control'] = 'no-store';
    const page = scriptInjector(length => {
      if (length !== undefined) replyHeaders['content-length'] = length;
      response.writeHead(remote.statusCode, replyHeaders);
    });
    const decoder = decoders[encoding]?.();
    pipeline([remote, decoder, page].filter(Boolean), error => { if (error) unavailable(); });
    page.pipe(response);
    response.on('close', () => remote.destroy());
  });
  proxy.on('timeout', () => proxy.destroy());
  proxy.on('error', unavailable);
  request.on('aborted', () => proxy.destroy()); request.pipe(proxy);
});
server.listen(Number(process.env.PORT || 5055), process.env.LISTEN_HOST || '0.0.0.0');
// As a container's first process, Node ignores a stop request unless it handles it. Docker then waits 10 seconds.
for (const signal of ['SIGTERM', 'SIGINT']) process.once(signal, () => { server.close(); setTimeout(() => process.exit(0), 2000).unref(); });
