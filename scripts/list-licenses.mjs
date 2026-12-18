import { readFile, mkdir, writeFile } from 'node:fs/promises';

const lock = JSON.parse(await readFile(new URL('../package-lock.json', import.meta.url), 'utf8'));
const root = lock.packages[''];
const direct = new Set([...Object.keys(root.dependencies ?? {}), ...Object.keys(root.devDependencies ?? {})]);
// These packages omit the license field in their published manifests.
const licenseOverrides = { '@react-three/rapier': 'MIT (upstream)', 'webgl-constants': 'MIT (package LICENSE)' };
const rows = [];
for (const [location, pkg] of Object.entries(lock.packages)) {
  if (!location || !location.includes('node_modules/')) continue;
  const name = pkg.name ?? location.split('node_modules/').at(-1);
  const license = typeof pkg.license === 'string' ? pkg.license : pkg.license ? JSON.stringify(pkg.license) : licenseOverrides[name] ?? 'Not declared';
  const kind = location === `node_modules/${name}` && direct.has(name) ? 'Direct' : 'Transitive';
  rows.push([name, pkg.version ?? 'unknown', license, kind]);
}
rows.sort((a, b) => a[0].localeCompare(b[0]) || a[1].localeCompare(b[1]));
const escape = value => String(value).replaceAll('|', '\\|');
const content = [
  '# Dependency licenses', '',
  'Generated from `package-lock.json` with `npm run licenses`. Optional platform packages are included.', '',
  'The two manifest omissions are resolved using the [React Three Rapier license](https://github.com/pmndrs/react-three-rapier/blob/main/LICENSE) and the installed `webgl-constants/LICENSE`.', '',
  '| Package | Version | Declared license | Type |', '| --- | --- | --- | --- |',
  ...rows.map(row => `| ${row.map(escape).join(' | ')} |`), '',
].join('\n');
await mkdir(new URL('../docs/', import.meta.url), { recursive: true });
await writeFile(new URL('../docs/dependency-licenses.md', import.meta.url), content);
// Include the notices for libraries and adapted code used by the browser bundle.
const notices = [
  ['Three.js', 'node_modules/three/LICENSE'],
  ['React', 'node_modules/react/LICENSE'],
  ['React DOM', 'node_modules/react-dom/LICENSE'],
  ['Meshoptimizer', 'node_modules/meshoptimizer/LICENSE.md'],
  ['Vite', 'node_modules/vite/LICENSE.md'],
  ['Adapted ocean engine', 'OCEAN_ENGINE_LICENSE.txt'],
];
const sections = [];
for (const [name, path] of notices) {
  sections.push(name + '\n' + '='.repeat(name.length) + '\n\n' +
    (await readFile(new URL('../' + path, import.meta.url), 'utf8')).trim());
}
const noticeText = sections.join('\n\n').replace(/[ \t]+(?=\r?$)/gm, '');
await writeFile(new URL('../public/assets/THIRD-PARTY-NOTICES.txt', import.meta.url), noticeText);
console.log(`Recorded ${rows.length} dependency entries.`);
