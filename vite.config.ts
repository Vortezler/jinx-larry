import { defineConfig } from 'vite';

// No backend credentials ever reach this site: hub matches talk to Game Hub
// over a MessagePort, so the CSP allows no outside connections.
const csp = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "connect-src 'self'",
  "media-src 'none'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join('; ');

export default defineConfig(({ command }) => ({
  base: '/jinx-larry/',
  build: { target: 'es2022', chunkSizeWarningLimit: 600 },
  server: { host: '127.0.0.1', port: 5181, strictPort: true },
  preview: { host: '127.0.0.1', port: 5181, strictPort: true },
  plugins: [{
    name: 'security-policy',
    transformIndexHtml: () => [
      // The dev server needs its websocket and inline module preamble.
      ...(command === 'build' ? [{ tag: 'meta', attrs: { 'http-equiv': 'Content-Security-Policy', content: csp }, injectTo: 'head-prepend' as const }] : []),
      { tag: 'meta', attrs: { name: 'referrer', content: 'no-referrer' }, injectTo: 'head-prepend' as const },
    ],
  }],
}));
