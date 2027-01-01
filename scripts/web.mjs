import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';

// Only these public assets enter the Pages branch. Never copy the checkout or .local.
const src = process.argv.includes('--local') ? '.local' : 'evidence';
const deployment = JSON.parse(readFileSync(src + '/sandbox.json', 'utf8'));
if (!deployment.binding?.hash || deployment.network !== 'testnet') throw Error('Missing sandbox binding');
const config = {
  id: deployment.contracts.sandbox.id, decimals: deployment.decimals,
  maxAge: deployment.maxAge, maxSpreadBps: deployment.maxSpreadBps,
};
mkdirSync('dist', { recursive: true });
for (const file of ['app.js','style.css','index.html','mark.svg','guard.svg']) {
  copyFileSync('web/' + file, 'dist/' + file);
}
for (const [from, to] of [
  ['@stellar/stellar-sdk/dist/stellar-sdk.min.js', 'stellar-sdk.min.js'],
  ['@stellar/stellar-sdk/LICENSE', 'stellar-license.txt'],
  ['@fontsource-variable/manrope/files/manrope-latin-wght-normal.woff2', 'manrope.woff2'],
  ['@fontsource-variable/manrope/LICENSE', 'manrope-license.txt'],
  ['@fontsource/ibm-plex-mono/files/ibm-plex-mono-latin-500-normal.woff2', 'plex.woff2'],
  ['@fontsource/ibm-plex-mono/LICENSE', 'plex-license.txt'],
]) copyFileSync('node_modules/' + from, 'dist/' + to);
writeFileSync('dist/config.js', 'export default ' + JSON.stringify(config) + ';\n');
writeFileSync('dist/.nojekyll', '');
console.log('Built dist/ for', config.id);
