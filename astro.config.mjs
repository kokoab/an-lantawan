import { createHash, randomBytes } from 'node:crypto';
import { cpSync, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import cloudflare from '@astrojs/cloudflare';
import svelte from '@astrojs/svelte';
import { defineConfig } from 'astro/config';

// PDF.js resolves these by filename at runtime. Copy only its rendering resources,
// including licences, so development and production need no CDN or PDF scripting.
function copyPdfAssets() {
  const pdfAssets = new URL('./public/pdfjs/', import.meta.url);
  const source = new URL('./node_modules/pdfjs-dist/', import.meta.url);
  const { version } = JSON.parse(readFileSync(new URL('package.json', source), 'utf8'));
  const marker = new URL('.version', pdfAssets);
  if (existsSync(marker) && readFileSync(marker, 'utf8') === version) return;
  rmSync(pdfAssets, { recursive: true, force: true });
  for (const name of ['cmaps', 'standard_fonts', 'iccs', 'wasm', 'LICENSE']) {
    cpSync(new URL(name, source), new URL(name, pdfAssets), {
      recursive: true,
      filter: (file) => !file.endsWith('.js') && !file.toLowerCase().includes('quickjs'),
    });
  }
  writeFileSync(marker, version);
}

// One id for this build, baked into the bundle. The edge cache keys pages by it, so HTML
// from an older build (which names scripts that no longer exist) is never served after a deploy.
const BUILD_ID = `${Date.now().toString(36)}-${randomBytes(4).toString('hex')}`;

// These run before first paint. Authorize exactly the source each component embeds.
const scriptHashes = ['opening.js', 'story-sections.js', 'theme.js'].map((file) => {
  const script = readFileSync(new URL(`./src/scripts/${file}`, import.meta.url));
  return `sha256-${createHash('sha256').update(script).digest('base64')}`;
});

export default defineConfig({
  site: 'https://anlantawan.com',
  output: 'server',
  // Publishing tools share an authenticated shell. Their scoped CSS must load under the original CSP.
  build: { inlineStylesheets: 'never' },
  adapter: cloudflare({ imageService: 'compile' }),
  integrations: [
    svelte(),
    {
      name: 'pdf-rendering-resources',
      hooks: { 'astro:build:start': copyPdfAssets, 'astro:server:setup': copyPdfAssets },
    },
  ],
  vite: { define: { __BUILD_ID__: JSON.stringify(BUILD_ID) } },
  session: false,
  devToolbar: { enabled: false },
  security: {
    // Rejects form posts that come from another site.
    checkOrigin: true,
    // Only scripts and styles from this site (plus the few services named here) can run.
    csp: {
      directives: [
        "default-src 'self'",
        "img-src 'self' data: https://lh3.googleusercontent.com",
        "font-src 'self' https://fonts.gstatic.com",
        "connect-src 'self'",
        "frame-src 'self' https://challenges.cloudflare.com https://www.youtube-nocookie.com https://drive.google.com",
        "object-src 'none'",
        "base-uri 'self'",
        "form-action 'self'",
        "frame-ancestors 'none'",
      ],
      styleDirective: { resources: ["'self'", 'https://fonts.googleapis.com'] },
      scriptDirective: {
        resources: ["'self'", 'https://challenges.cloudflare.com'],
        hashes: scriptHashes,
      },
    },
  },
});
