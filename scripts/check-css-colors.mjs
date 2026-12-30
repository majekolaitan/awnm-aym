import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const ROOT = join(process.cwd(), 'src', 'app');
const ALLOW_FILE = join(ROOT, 'styles', 'tokens.css');
const COLOR_PATTERN = /#[0-9a-fA-F]{3,8}\b|\brgba?\(|\bhsla?\(/g;

function walk(dir) {
  const files = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    const stat = statSync(full);
    if (stat.isDirectory()) {
      files.push(...walk(full));
    } else if (full.endsWith('.css')) {
      files.push(full);
    }
  }
  return files;
}

let violations = 0;
for (const file of walk(ROOT)) {
  if (file === ALLOW_FILE) continue;
  const content = readFileSync(file, 'utf8');
  const lines = content.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.trim().startsWith('/*') || line.trim().startsWith('*')) continue;
    const matches = line.match(COLOR_PATTERN);
    if (matches) {
      violations += matches.length;
      console.error(`${relative(process.cwd(), file)}:${i + 1}: raw colour ${matches.join(', ')}`);
    }
  }
}

if (violations > 0) {
  console.error(`\nFound ${violations} raw colour literal(s) outside tokens.css.`);
  process.exit(1);
}

console.log('OK: no raw colour literals found outside tokens.css.');
