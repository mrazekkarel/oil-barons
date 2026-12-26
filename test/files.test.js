import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, existsSync } from 'node:fs';

const root = new URL('..', import.meta.url);

test('everything the game needs is kept for playing without a connection', () => {
  const list = [...readFileSync(new URL('sw.js', root), 'utf8').matchAll(/^ {2}'(.+)',$/gm)].map((m) => m[1]);
  list.filter((file) => file !== './').forEach((file) => assert.ok(existsSync(new URL(file, root)), `${file} is gone`));
  for (const folder of ['src', 'vendor', 'icons']) {
    for (const file of readdirSync(new URL(folder, root), { recursive: true })) {
      if (/\.(js|png)$/.test(file)) assert.ok(list.includes(`${folder}/${file.replaceAll('\\', '/')}`), `add ${folder}/${file} to sw.js`);
    }
  }
});
