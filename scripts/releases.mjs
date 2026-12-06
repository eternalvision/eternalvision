// Writes the latest ECMact releases into README.md between the releases markers.
import { readFile, writeFile } from 'node:fs/promises';

const repo = 'eternalvision/ecmact';
const count = 3;
const start = '<!-- releases:start -->';
const end = '<!-- releases:end -->';

const headers = {
  accept: 'application/vnd.github+json',
  'user-agent': 'eternalvision-profile-releases',
  ...(process.env.GITHUB_TOKEN ? { authorization: `Bearer ${process.env.GITHUB_TOKEN}` } : {}),
};

const response = await fetch(`https://api.github.com/repos/${repo}/releases?per_page=${count}`, { headers });
if (!response.ok) {
  throw new Error(`GET releases: ${response.status}`);
}
const releases = (await response.json()).filter((release) => !release.draft);
const escape = (text) => String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const items = releases
  .map((release) => {
    const published = new Date(release.published_at);
    const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const date = `${published.getUTCDate()} ${months[published.getUTCMonth()]} ${published.getUTCFullYear()}`;
    const name = release.name && release.name !== release.tag_name ? ` - ${escape(release.name)}` : '';
    return `<li><a href="${release.html_url}"><code>${escape(release.tag_name)}</code></a>${name} · ${date}</li>`;
  })
  .join('\n');
const block = releases.length
  ? `${start}\n<p align="center"><strong>Latest ECMact releases</strong></p>\n<ul>\n${items}\n</ul>\n${end}`
  : `${start}\n${end}`;

const readme = await readFile('README.md', 'utf8');
const from = readme.indexOf(start);
const to = readme.indexOf(end);
if (from === -1 || to === -1 || to < from) {
  throw new Error('README.md has no releases markers');
}
const next = readme.slice(0, from) + block + readme.slice(to + end.length);
if (next !== readme) {
  await writeFile('README.md', next);
  console.log(`releases block updated with ${releases.length} releases`);
} else {
  console.log('releases block unchanged');
}
