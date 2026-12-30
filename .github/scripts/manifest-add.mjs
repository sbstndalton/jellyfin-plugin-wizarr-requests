// Adds one released version to the top of manifest.json, the catalog that Jellyfin reads.
// Usage: node manifest-add.mjs <version x.y.z.0> <zip url> <md5> <ISO time> < release-notes
import fs from 'node:fs';

const [version, sourceUrl, checksum, timestamp] = process.argv.slice(2);
const fail = message => { console.error(message); process.exit(1); };
if (!/^\d+\.\d+\.\d+\.0$/.test(version || '')) fail('Bad version');
if (!/^https:\/\/github\.com\/[\w./-]+\.zip$/.test(sourceUrl || '')) fail('Bad zip address');
if (!/^[0-9a-f]{32}$/.test(checksum || '')) fail('Bad checksum');
if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(timestamp || '')) fail('Bad time');

const manifest = JSON.parse(fs.readFileSync('manifest.json', 'utf8'));
const meta = JSON.parse(fs.readFileSync('meta.json', 'utf8'));
const plugin = manifest.find(entry => entry.guid === meta.guid) || fail('Plugin not found in manifest.json');
if (plugin.versions.some(entry => entry.version === version)) fail(`${version} is already in manifest.json`);
const newer = (a, b) => a.split('.').map(Number).reduce((r, n, i) => r || n - Number(b.split('.')[i]), 0) > 0;
if (plugin.versions[0] && !newer(version, plugin.versions[0].version)) fail(`${version} is not newer than ${plugin.versions[0].version}`);

const changelog = fs.readFileSync(0, 'utf8').trim() || `Version ${version}`;
plugin.versions.unshift({ version, changelog, targetAbi: meta.targetAbi, sourceUrl, checksum, timestamp });
fs.writeFileSync('manifest.json', JSON.stringify(manifest, null, 2) + '\n');
