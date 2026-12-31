import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');
const targetDir = path.join(__dirname, 'app');

fs.rmSync(targetDir, { recursive: true, force: true });
fs.mkdirSync(path.join(targetDir, 'public'), { recursive: true });
fs.copyFileSync(path.join(rootDir, 'server.js'), path.join(targetDir, 'server.js'));
fs.cpSync(path.join(rootDir, 'public'), path.join(targetDir, 'public'), { recursive: true });
console.log('Prepared electron/app assets.');
