import { copyFile, mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const source = fileURLToPath(
  new URL('../node_modules/sql.js/dist/sql-wasm.wasm', import.meta.url),
);
const destination = resolve('public/assets/sql-wasm.wasm');

await mkdir(dirname(destination), { recursive: true });
await copyFile(source, destination);
