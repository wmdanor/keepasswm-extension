import { build } from 'vite';
import preact from '@preact/preset-vite';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createManifest, TARGET_NAMES } from './manifest.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = resolve(__dirname, '..');
const distRoot = resolve(root, 'dist');
const isWatch = process.argv.includes('--watch');

const aliases = {
  '@shared': resolve(root, 'src/shared'),
  '@protocol': resolve(root, 'src/protocol'),
  '@background': resolve(root, 'src/background'),
  '@content': resolve(root, 'src/content'),
  '@ui': resolve(root, 'src/ui'),
};

async function buildTarget(target) {
  const dist = resolve(distRoot, target);
  mkdirSync(dist, { recursive: true });

  // 1. UI pages (popup + options)
  await build({
    configFile: false,
    root: resolve(root, 'src/ui'),
    base: './',
    plugins: [preact()],
    resolve: { alias: aliases },
    build: {
      outDir: dist,
      emptyOutDir: false,
      sourcemap: isWatch,
      rollupOptions: {
        input: {
          popup: resolve(root, 'src/ui/popup/index.html'),
          options: resolve(root, 'src/ui/options/index.html'),
          ...(target === 'chromium' && { offscreen: resolve(root, 'src/ui/offscreen/index.html') }),
        },
      },
      watch: isWatch ? {} : null,
    },
  });

  // 2. Background script (self-contained IIFE: an event page in Firefox, a service worker in Chromium)
  await build({
    configFile: false,
    root,
    resolve: { alias: aliases },
    build: {
      outDir: dist,
      emptyOutDir: false,
      sourcemap: isWatch,
      lib: {
        entry: resolve(root, 'src/background/index.ts'),
        name: 'KeePassWMBackground',
        formats: ['iife'],
        fileName: () => 'background.js',
      },
      rollupOptions: {
        output: {
          inlineDynamicImports: true,
        },
      },
      watch: isWatch ? {} : null,
    },
  });

  // 3. Content script (self-contained IIFE, Shadow DOM Preact UI included)
  await build({
    configFile: false,
    root,
    plugins: [preact()],
    resolve: { alias: aliases },
    build: {
      outDir: dist,
      emptyOutDir: false,
      sourcemap: isWatch,
      lib: {
        entry: resolve(root, 'src/content/index.ts'),
        name: 'KeePassWMContent',
        formats: ['iife'],
        fileName: () => 'content.js',
      },
      rollupOptions: {
        output: {
          inlineDynamicImports: true,
        },
      },
      watch: isWatch ? {} : null,
    },
  });

  // 4. Page-world Passkeys / WebAuthn bridge (self-contained IIFE)
  await build({
    configFile: false,
    root,
    resolve: { alias: aliases },
    build: {
      outDir: dist,
      emptyOutDir: false,
      sourcemap: isWatch,
      lib: {
        entry: resolve(root, 'src/content/passkeys-page.ts'),
        name: 'KeePassWMPasskeys',
        formats: ['iife'],
        fileName: () => 'passkeys-page.js',
      },
      rollupOptions: {
        output: {
          inlineDynamicImports: true,
        },
      },
      watch: isWatch ? {} : null,
    },
  });

  // Vite has already copied the icons from public/
  writeFileSync(resolve(dist, 'manifest.json'), `${JSON.stringify(createManifest(target), null, 2)}\n`);
  console.log(`\n[build] ${target} extension built to dist/${target}/\n`);
}

async function runBuild() {
  if (!isWatch) {
    rmSync(distRoot, { recursive: true, force: true });
  }
  for (const target of TARGET_NAMES) {
    await buildTarget(target);
  }
}

runBuild().catch((err) => {
  console.error('[build] Failed:', err);
  process.exit(1);
});
