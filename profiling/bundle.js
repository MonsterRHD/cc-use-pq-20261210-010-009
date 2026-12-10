import { brotliCompressSync } from 'node:zlib';
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { rollup } from 'rollup';

async function mode(folder, template, single) {
  const build = await rollup({ input: 'site/app.js' });
  try {
    const { output } = await build.write({
      dir: folder, format: 'es', inlineDynamicImports: single,
      entryFileNames: 'assets/stage-[hash].js', chunkFileNames: 'assets/[name]-[hash].js',
    });
    const parts = output.filter(item => item.type === 'chunk').map(item => ({
      url: '/' + item.fileName, entry: item.isEntry, size: Buffer.byteLength(item.code),
      brotli: brotliCompressSync(item.code).length,
      sources: Object.entries(item.modules).filter(([, info]) => info.renderedLength > 0)
        .map(([file]) => relative(process.cwd(), file)).sort(),
      imports: item.imports.map(file => '/' + file),
      lazy: item.dynamicImports.map(file => '/' + file),
    }));
    const manifest = { entry: parts.find(part => part.entry).url, parts };
    await Promise.all([
      writeFile(join(folder, 'index.html'), template.replace('__APP__', manifest.entry)),
      copyFile('site/stage.css', join(folder, 'stage.css')),
      writeFile(join(folder, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n'),
    ]);
    return manifest;
  } finally { await build.close(); }
}

export async function bundle(root) {
  const template = await readFile('site/index.html', 'utf8');
  await mkdir(root, { recursive: true });
  return {
    split: await mode(join(root, 'split'), template, false),
    single: await mode(join(root, 'single'), template, true),
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const result = await bundle(resolve('dist'));
  console.log(JSON.stringify(result, null, 2));
}
