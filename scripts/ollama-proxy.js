/**
 * Ollama rejects any request whose Host header isn't localhost/127.0.0.1 (DNS-rebinding
 * protection, not configurable via OLLAMA_ORIGINS). Tunnelling tools like ngrok forward the
 * public hostname as-is, so Ollama 403s every tunnelled request. This proxy sits between the
 * tunnel and Ollama and rewrites the Host header back to localhost before forwarding.
 *
 * Usage: node scripts/ollama-proxy.js
 * Then point ngrok at this proxy's port instead of Ollama's port directly.
 */
const http = require('http');

const TARGET_HOST = '127.0.0.1';
const TARGET_PORT = Number(process.env.OLLAMA_PORT) || 11434;
const LISTEN_PORT = Number(process.env.PROXY_PORT) || 11435;

const server = http.createServer((req, res) => {
  const proxyReq = http.request(
    {
      host: TARGET_HOST,
      port: TARGET_PORT,
      path: req.url,
      method: req.method,
      headers: { ...req.headers, host: `${TARGET_HOST}:${TARGET_PORT}` },
    },
    (proxyRes) => {
      res.writeHead(proxyRes.statusCode, proxyRes.headers);
      proxyRes.pipe(res, { end: true });
    }
  );
  proxyReq.on('error', (err) => {
    res.writeHead(502);
    res.end(`Ollama proxy error: ${err.message}`);
  });
  req.pipe(proxyReq, { end: true });
});

server.listen(LISTEN_PORT, () => {
  console.log(`Ollama Host-header proxy listening on ${LISTEN_PORT}, forwarding to ${TARGET_HOST}:${TARGET_PORT}`);
});
