// Used by workflows/release.yml. `check <tag>` compares the tag with the app; `pack <tag>` collects
// the zip, its SHA-256 and the notes in release/.
import { createHash } from 'node:crypto';
import fs from 'node:fs';

const [step, tag = ''] = process.argv.slice(2);
const fail = (why) => {
  console.error(why);
  process.exit(1);
};
const [, app, version] = /^(tagged|no-twins)-v(\d+\.\d+\.\d+)$/.exec(tag) ?? [];
if (!app) fail(`${tag}: expected tagged-v1.2.3 or no-twins-v1.2.3`);
const at = `apps/${app}`;
const json = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));

const written = json(`${at}/package.json`).version;
if (written !== version) fail(`${at}/package.json says ${written}, the tag says ${version}`);
const notes = fs
  .readFileSync(`${at}/CHANGELOG.md`, 'utf8')
  .split(/^## /m)
  .find((part) => part.split('\n', 1)[0].split(' ')[0] === version)
  ?.split('\n')
  .slice(1)
  .join('\n')
  .trim();
if (!notes) fail(`${at}/CHANGELOG.md has nothing under "## ${version}"`);

if (step === 'check') {
  const out = `app=${app}\nversion=${version}\n`;
  if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, out);
  console.log(out);
} else if (step === 'pack') {
  const built = json(`${at}/.output/chrome-mv3/manifest.json`).version;
  if (built !== version) fail(`the built extension says ${built}, the tag says ${version}`);
  // A development build names the folders of the computer that made it, on every element.
  const own = fs
    .readdirSync(`${at}/.output/chrome-mv3`, { recursive: true, withFileTypes: true })
    .filter((f) => f.isFile())
    .map((f) => `${f.parentPath}/${f.name}`)
    .filter((f) => /jsxDEV|fileName:"|\/(Users|home)\/(?!web_user)\w/.test(fs.readFileSync(f, 'latin1')));
  if (own.length) fail(`a development build, or a path of this computer, in: ${own.join(', ')}`);
  const name = `${app}-${version}-chrome.zip`;
  const zip = fs.readFileSync(`${at}/.output/${name}`);
  fs.mkdirSync('release', { recursive: true });
  fs.writeFileSync(`release/${name}`, zip);
  const sum = createHash('sha256').update(zip).digest('hex');
  fs.writeFileSync(`release/${name}.sha256`, `${sum}  ${name}\n`);
  const install =
    app === 'tagged'
      ? `\n\n**Install or update:** see the [README](https://github.com/${process.env.GITHUB_REPOSITORY}#install-tagged). Save a copy of your data in Settings first.`
      : '';
  fs.writeFileSync('release/notes.md', `${notes}${install}\n`);
  console.log(`release/${name} ${zip.length} bytes ${sum}`);
} else fail('check or pack');
