import { build } from 'vite';
import preact from '@preact/preset-vite';
import { cpSync, mkdirSync, rmSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = resolve(__dirname, '..');
const dist = resolve(root, 'dist');
const isWatch = process.argv.includes('--watch');

const aliases = {
  '@shared': resolve(root, 'src/shared'),
  '@protocol': resolve(root, 'src/protocol'),
  '@background': resolve(root, 'src/background'),
  '@content': resolve(root, 'src/content'),
  '@ui': resolve(root, 'src/ui'),
};

function copyStatic() {
  mkdirSync(dist, { recursive: true });
  cpSync(resolve(root, 'manifest.json'), resolve(dist, 'manifest.json'));
  cpSync(resolve(root, 'public/icons'), resolve(dist, 'icons'), { recursive: true });
}

async function runBuild() {
  if (!isWatch) {
    rmSync(dist, { recursive: true, force: true });
  }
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
        },
      },
      watch: isWatch ? {} : null,
    },
  });

  // 2. Background script (self-contained IIFE for Firefox MV3 background.scripts)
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
        name: 'KeePassXCModernBackground',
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
        name: 'KeePassXCModernContent',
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
        name: 'KeePassXCModernPasskeys',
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

  copyStatic();
  console.log('\n[build] Firefox extension built to dist/');
}

runBuild().catch((err) => {
  console.error('[build] Failed:', err);
  process.exit(1);
});
