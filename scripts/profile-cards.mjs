// Draws the SVG cards of the profile README: one card per featured repository and a stats card.
// Runs in the profile-cards workflow; writes into the directory given as the first argument.
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const user = 'eternalvision';
const featured = [
  { repo: 'ecmact' },
  {
    repo: 'em-spotify-widget',
    description: 'Live Spotify widgets for any site: a script, an iframe or an SVG image for a README.',
  },
];
const outDir = process.argv[2] ?? 'dist';
const token = process.env.GITHUB_TOKEN;

// Monochrome languages: the largest share is the brightest grey.
const languageShades = ['#ffffff', '#d1d1d6', '#aeaeb2', '#8e8e93', '#636366', '#48484a'];
const font = "-apple-system, BlinkMacSystemFont, 'Segoe UI', Helvetica, Arial, sans-serif";
// Pure black monochrome: #000000 surfaces, white ink, system greys.
const theme = { background: '#000000', border: '#2c2c2e', title: '#ffffff', text: '#8e8e93', accent: '#ffffff' };

const headers = {
  accept: 'application/vnd.github+json',
  'user-agent': `${user}-profile-cards`,
  ...(token ? { authorization: `Bearer ${token}` } : {}),
};

const rest = async (path) => {
  const response = await fetch(`https://api.github.com${path}`, { headers });
  if (!response.ok) {
    const limited = response.headers.get('x-ratelimit-remaining') === '0';
    throw new Error(`GET ${path}: ${response.status}${limited ? ' (rate limit reached, set GITHUB_TOKEN)' : ''}`);
  }
  return response.json();
};

// Reads every page of a list endpoint.
const restAll = async (path) => {
  const items = [];
  for (let page = 1; ; page += 1) {
    const batch = await rest(`${path}${path.includes('?') ? '&' : '?'}per_page=100&page=${page}`);
    items.push(...batch);
    if (batch.length < 100) {
      return items;
    }
  }
};

const gitlabUser = 'eternalvision';

// GitHub contribution calendar of the last year, as date -> count. Needs a token.
const githubCalendar = async () => {
  if (!token) {
    return new Map();
  }
  const query = `query { user(login: "${user}") { contributionsCollection { contributionCalendar { weeks { contributionDays { date contributionCount } } } } } }`;
  let body = {};
  try {
    const response = await fetch('https://api.github.com/graphql', {
      method: 'POST',
      headers: { ...headers, 'content-type': 'application/json' },
      body: JSON.stringify({ query }),
    });
    body = response.ok ? await response.json() : {};
    if (!response.ok || body.errors) {
      console.warn(`github calendar incomplete: ${response.status} ${(body.errors ?? []).map((error) => error.message).join('; ')}`);
    }
  } catch (error) {
    console.warn(`github calendar skipped: ${error.message}`);
  }
  const weeks = body.data?.user?.contributionsCollection?.contributionCalendar?.weeks ?? [];
  return new Map(weeks.flatMap((week) => week.contributionDays.map((day) => [day.date, day.contributionCount])));
};

// Public gitlab.com calendar, as date -> count. An unreachable GitLab gives an empty map.
const gitlabCalendar = async () => {
  try {
    const response = await fetch(`https://gitlab.com/users/${gitlabUser}/calendar.json`, {
      headers: { accept: 'application/json', 'user-agent': headers['user-agent'] },
    });
    if (!response.ok) {
      console.warn(`gitlab calendar skipped: ${response.status}`);
      return new Map();
    }
    return new Map(Object.entries(await response.json()));
  } catch (error) {
    console.warn(`gitlab calendar skipped: ${error.message}`);
    return new Map();
  }
};

const contributionsLastYear = async () => {
  if (!token) {
    return null;
  }
  const query = `query { user(login: "${user}") { contributionsCollection { contributionCalendar { totalContributions } } } }`;
  const response = await fetch('https://api.github.com/graphql', {
    method: 'POST',
    headers: { ...headers, 'content-type': 'application/json' },
    body: JSON.stringify({ query }),
  });
  if (!response.ok) {
    return null;
  }
  const body = await response.json();
  if (body.errors) {
    console.warn(`contributions skipped: ${body.errors.map((error) => error.message).join('; ')}`);
  }
  return body.data?.user?.contributionsCollection?.contributionCalendar?.totalContributions ?? null;
};

const escape = (text) =>
  String(text)
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

// Splits a description into at most `lines` lines of about `width` characters.
const wrap = (text, width, lines) => {
  const result = [];
  let line = '';
  for (const word of text.split(/\s+/)) {
    if (line && (line + ' ' + word).length > width) {
      result.push(line);
      line = word;
    } else {
      line = (line + ' ' + word).trim();
    }
  }
  result.push(line);
  if (result.length > lines) {
    const kept = result.slice(0, lines);
    kept[lines - 1] = `${kept[lines - 1].replace(/[.,;:]?$/, '')}…`;
    return kept;
  }
  return result;
};

// Snow falls in the cards and banners from December to February.
const winter = [11, 0, 1].includes(new Date().getUTCMonth());

// Seeded generator (mulberry32), so the snow of an image stays the same between daily rebuilds.
const random = (seed) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let value = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  value = (value + Math.imul(value ^ (value >>> 7), 61 | value)) ^ value;
  return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
};

// FNV-1a hash of a string, a seed for cards of the same size.
const hash = (text) => [...text].reduce((value, char) => Math.imul(value ^ char.charCodeAt(0), 16777619), 2166136261);

// CSS for the falling flakes; an image keeps its own keyframes for its height.
const snowStyle = (height) =>
  winter
    ? `@keyframes snow-fall{from{transform:translateY(-8px)}to{transform:translateY(${height + 8}px)}}` +
      '@keyframes snow-sway{from{transform:translateX(-3px)}to{transform:translateX(3px)}}' +
      '.snow-fall{animation:snow-fall linear infinite}.snow-sway{animation:snow-sway ease-in-out infinite alternate}' +
      '@media (prefers-reduced-motion:reduce){.snow{display:none}}'
    : '';

// A layer of white flakes over an image of the given size; empty outside winter.
const snow = (width, height, seed) => {
  if (!winter) {
    return '';
  }
  const next = random(seed);
  // At most 48 flakes, so a large image does not get heavy to animate.
  const count = Math.min(48, Math.round((width * height) / 2200));
  const flakes = Array.from({ length: count }, () => {
    const x = (next() * width).toFixed(1);
    const radius = (0.8 + next() * 1.4).toFixed(2);
    const opacity = (0.35 + next() * 0.55).toFixed(2);
    const fall = 7 + next() * 9;
    const sway = 2.5 + next() * 2.5;
    return (
      `<g transform="translate(${x} 0)"><g class="snow-fall" style="animation-duration:${fall.toFixed(1)}s;animation-delay:-${(next() * fall).toFixed(1)}s">` +
      `<circle class="snow-sway" r="${radius}" fill="#ffffff" fill-opacity="${opacity}" style="animation-duration:${sway.toFixed(1)}s"/></g></g>`
    );
  });
  return `<g class="snow" aria-hidden="true">${flakes.join('')}</g>`;
};

const frame = (width, height, body, seed = width * height) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img">` +
  `<style>text{font-family:${font}}${snowStyle(height)}</style>` +
  `<rect x="0.5" y="0.5" width="${width - 1}" height="${height - 1}" rx="10" fill="${theme.background}" stroke="${theme.border}"/>` +
  body +
  (winter
    ? `<clipPath id="card"><rect x="0.5" y="0.5" width="${width - 1}" height="${height - 1}" rx="10"/></clipPath>` +
      `<g clip-path="url(#card)">${snow(width, height, seed)}</g>`
    : '') +
  '</svg>';

// Wide banners in place of capsule-render, so the header and the footer can carry the snow too.
const bannerWidth = 854;
// The back wave layers are wider than the banner, so they can drift sideways without showing an edge.
const layerWidth = bannerWidth + 40;
const bannerGradient = (id, stops) =>
  `<linearGradient id="${id}" x1="0" x2="1" y1="0" y2="0">` +
  stops.map((color, index) => `<stop offset="${index / (stops.length - 1)}" stop-color="${color}"/>`).join('') +
  '</linearGradient>';
const bannerStyle = (height) =>
  `<style>text{font-family:${font}}` +
  '@keyframes wave{from{transform:translateX(0)}to{transform:translateX(-40px)}}' +
  '.wave{animation:wave 6s ease-in-out infinite alternate}' +
  '@media (prefers-reduced-motion:reduce){.wave{animation:none}}' +
  `${snowStyle(height)}</style>`;
// One period of a smooth wave from x = `from` to x = `to` around the height `base`: a crest of `lift`, then a trough.
const waveEdge = (from, to, base, lift) => {
  const step = Math.round((to - from) / 6);
  const middle = Math.round((from + to) / 2);
  return `C ${from + step} ${base + lift}, ${from + 2 * step} ${base + lift}, ${middle} ${base} S ${to - step} ${base - lift}, ${to} ${base}`;
};
const banner = (height, gradient, layers, title, body, seed) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${bannerWidth}" height="${height}" viewBox="0 0 ${bannerWidth} ${height}" role="img">` +
  `<title>${escape(title)}</title>` +
  bannerStyle(height) +
  `<defs>${gradient}</defs>` +
  layers +
  body +
  snow(bannerWidth, height, seed) +
  '</svg>';

// Header: a filled band whose lower edge waves, the name and the role on it.
const headerBanner = (name, role) => {
  const height = 190;
  const shape = (width, base, lift) => `M0 0H${width}V${base} ${waveEdge(width, 0, base, lift)}Z`;
  return banner(
    height,
    bannerGradient('band', ['#000000', '#0a0a0a', '#1c1c1e']),
    `<path class="wave" d="${shape(layerWidth, 156, 24)}" fill="url(#band)" opacity="0.4"/>` +
      `<path class="wave" style="animation-duration:9s" d="${shape(layerWidth, 146, -20)}" fill="url(#band)" opacity="0.4"/>` +
      `<path d="${shape(bannerWidth, 136, 16)}" fill="url(#band)"/>`,
    name,
    `<text x="${bannerWidth / 2}" y="86" text-anchor="middle" font-size="42" font-weight="700" fill="#ffffff">${escape(name)}</text>` +
      `<text x="${bannerWidth / 2}" y="120" text-anchor="middle" font-size="16" font-weight="600" fill="#ffffff">${escape(role)}</text>`,
    7,
  );
};

// Footer: the same band upside down, its upper edge waves.
const footerBanner = () => {
  const height = 110;
  const shape = (width, base, lift) => `M0 ${height}V${base} ${waveEdge(0, width, base, lift)}V${height}Z`;
  return banner(
    height,
    bannerGradient('band', ['#1c1c1e', '#0a0a0a', '#000000']),
    `<path class="wave" d="${shape(layerWidth, 30, 18)}" fill="url(#band)" opacity="0.4"/>` +
      `<path class="wave" style="animation-duration:9s" d="${shape(layerWidth, 42, -14)}" fill="url(#band)" opacity="0.4"/>` +
      `<path d="${shape(bannerWidth, 54, 12)}" fill="url(#band)"/>`,
    'Footer wave',
    '',
    11,
  );
};

const repoIcon = (x, y) =>
  `<path transform="translate(${x} ${y})" fill="${theme.accent}" d="M2 2.5A2.5 2.5 0 0 1 4.5 0h8.75a.75.75 0 0 1 .75.75v12.5a.75.75 0 0 1-.75.75h-2.5a.75.75 0 0 1 0-1.5h1.75v-2h-8a1 1 0 0 0-.714 1.7.75.75 0 1 1-1.072 1.05A2.495 2.495 0 0 1 2 11.5Zm10.5-1h-8a1 1 0 0 0-1 1v6.708A2.486 2.486 0 0 1 4.5 9h8ZM5 12.25a.25.25 0 0 1 .25-.25h3.5a.25.25 0 0 1 .25.25v3.25a.25.25 0 0 1-.4.2l-1.45-1.087a.249.249 0 0 0-.3 0L5.4 15.7a.25.25 0 0 1-.4-.2Z"/>`;

const starIcon = (x, y) =>
  `<path transform="translate(${x} ${y})" fill="${theme.text}" d="M8 .25a.75.75 0 0 1 .673.418l1.882 3.815 4.21.612a.75.75 0 0 1 .416 1.279l-3.046 2.97.719 4.192a.751.751 0 0 1-1.088.791L8 12.347l-3.766 1.98a.75.75 0 0 1-1.088-.79l.72-4.194L.818 6.374a.75.75 0 0 1 .416-1.28l4.21-.611L7.327.668A.75.75 0 0 1 8 .25Z"/>`;

const forkIcon = (x, y) =>
  `<path transform="translate(${x} ${y})" fill="${theme.text}" d="M5 5.372v.878c0 .414.336.75.75.75h4.5a.75.75 0 0 0 .75-.75v-.878a2.25 2.25 0 1 1 1.5 0v.878a2.25 2.25 0 0 1-2.25 2.25h-1.5v2.128a2.251 2.251 0 1 1-1.5 0V8.5h-1.5A2.25 2.25 0 0 1 3.5 6.25v-.878a2.25 2.25 0 1 1 1.5 0ZM5 3.25a.75.75 0 1 0-1.5 0 .75.75 0 0 0 1.5 0Zm6.75.75a.75.75 0 1 0 0-1.5.75.75 0 0 0 0 1.5Zm-3 8.75a.75.75 0 1 0-1.5 0 .75.75 0 0 0 1.5 0Z"/>`;

const repoCard = (repo, description) => {
  const width = 400;
  const height = 130;
  const lines = wrap(description ?? 'No description.', 58, 2);
  const language = repo.language ?? 'Other';
  const color = theme.title;
  const text =
    `<clipPath id="description"><rect x="20" y="44" width="${width - 40}" height="40"/></clipPath>` +
    `<g clip-path="url(#description)">` +
    lines
      .map((line, index) => `<text x="20" y="${62 + index * 18}" font-size="13" fill="${theme.text}">${escape(line)}</text>`)
      .join('') +
    '</g>';
  const footer =
    `<circle cx="26" cy="106" r="6" fill="${color}"/>` +
    `<text x="38" y="110" font-size="12" fill="${theme.text}">${escape(language)}</text>` +
    starIcon(140, 98) +
    `<text x="160" y="110" font-size="12" fill="${theme.text}">${repo.stargazers_count}</text>` +
    forkIcon(200, 98) +
    `<text x="220" y="110" font-size="12" fill="${theme.text}">${repo.forks_count}</text>`;
  return frame(
    width,
    height,
    repoIcon(20, 20) +
      `<text x="42" y="33" font-size="15" font-weight="600" fill="${theme.title}">${escape(repo.name)}</text>` +
      text +
      footer,
    hash(repo.name),
  );
};

const statsCard = ({ repos, stars, followers, contributions, languages }) => {
  const width = 400;
  const height = 190;
  const rows = [
    ['Public repositories', repos],
    ['Stars earned', stars],
    ['Followers', followers],
    ...(contributions === null ? [] : [['Contributions, last year', contributions]]),
  ];
  const stats = rows
    .map(
      ([label, value], index) =>
        `<text x="20" y="${60 + index * 22}" font-size="13" fill="${theme.text}">${label}</text>` +
        `<text x="${width - 20}" y="${60 + index * 22}" font-size="13" font-weight="600" text-anchor="end" fill="${theme.title}">${value}</text>`,
    )
    .join('');
  const total = languages.reduce((sum, [, bytes]) => sum + bytes, 0) || 1;
  const barY = 60 + rows.length * 22;
  const barWidth = width - 40;
  let x = 20;
  const bar = languages
    .map(([, bytes], index) => {
      const part = (bytes / total) * barWidth;
      const rect = `<rect x="${x.toFixed(2)}" y="${barY}" width="${part.toFixed(2)}" height="8" fill="${languageShades[index] ?? languageShades.at(-1)}"/>`;
      x += part;
      return rect;
    })
    .join('');
  const legend = languages
    .map(([name, bytes], index) => {
      const lx = 20 + (index % 3) * 125;
      const ly = barY + 30 + Math.floor(index / 3) * 18;
      return (
        `<circle cx="${lx + 5}" cy="${ly - 4}" r="5" fill="${languageShades[index] ?? languageShades.at(-1)}"/>` +
        `<text x="${lx + 15}" y="${ly}" font-size="12" fill="${theme.text}">${escape(name.length > 12 ? `${name.slice(0, 11)}…` : name)} ${((bytes / total) * 100).toFixed(1)}%</text>`
      );
    })
    .join('');
  return frame(
    width,
    height + (languages.length > 3 ? 18 : 0),
    `<text x="20" y="33" font-size="15" font-weight="600" fill="${theme.title}">GitHub stats</text>` +
      stats +
      `<clipPath id="bar"><rect x="20" y="${barY}" width="${barWidth}" height="8" rx="4"/></clipPath>` +
      `<g clip-path="url(#bar)">${bar}</g>` +
      legend,
  );
};

// Mixes a hex colour towards black; used for the darker side faces of a column.
const shade = (hex, amount) => {
  const from = hex.match(/\w\w/g).map((part) => Number.parseInt(part, 16))
  const to = [0, 0, 0]
  return `#${from.map((value, index) => Math.round(value + (to[index] - value) * amount).toString(16).padStart(2, '0')).join('')}`
}

// Isometric calendar of the last 53 weeks; a column grows with the contributions of its day.
const isoCalendar = (github, gitlab) => {
  const today = new Date();
  const start = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate() - 364));
  start.setUTCDate(start.getUTCDate() - start.getUTCDay());
  const days = [];
  for (let date = new Date(start); date <= today; date.setUTCDate(date.getUTCDate() + 1)) {
    const key = date.toISOString().slice(0, 10);
    days.push({ key, count: (github.get(key) ?? 0) + (gitlab.get(key) ?? 0) });
  }
  const max = Math.max(1, ...days.map((day) => day.count));
  const a = 7.2;
  const b = 4.2;
  const maxHeight = 54;
  const weeks = Math.ceil(days.length / 7);
  const width = 480;
  const originX = (width - (weeks + 7) * a) / 2 + 7 * a;
  const originY = 70 + maxHeight;
  const shades = ['#2c2c2e', '#545456', '#8e8e93', '#d1d1d6', '#ffffff'];
  const cells = days
    .map((day, index) => ({ ...day, week: Math.floor(index / 7), weekday: index % 7 }))
    .sort((left, right) => left.week + left.weekday - (right.week + right.weekday))
    .map(({ count, week, weekday }) => {
      const level = count === 0 ? 0 : Math.min(4, 1 + Math.floor((Math.log(count + 1) / Math.log(max + 1)) * 4));
      const height = count === 0 ? 1.5 : 3 + (Math.log(count + 1) / Math.log(max + 1)) * maxHeight;
      const x = originX + (week - weekday) * a;
      const y = originY + (week + weekday) * b;
      const top = `${x},${y - height} ${x + a},${y - height + b} ${x},${y - height + 2 * b} ${x - a},${y - height + b}`;
      const left = `${x - a},${y - height + b} ${x},${y - height + 2 * b} ${x},${y + 2 * b} ${x - a},${y + b}`;
      const right = `${x + a},${y - height + b} ${x},${y - height + 2 * b} ${x},${y + 2 * b} ${x + a},${y + b}`;
      return (
        `<polygon points="${left}" fill="${shade(shades[level], 0.2)}"/>` +
        `<polygon points="${right}" fill="${shade(shades[level], 0.4)}"/>` +
        `<polygon points="${top}" fill="${shades[level]}"/>`
      );
    })
    .join('');
  const githubTotal = days.reduce((sum, day) => sum + (github.get(day.key) ?? 0), 0);
  const gitlabTotal = days.reduce((sum, day) => sum + (gitlab.get(day.key) ?? 0), 0);
  const height = Math.ceil(originY + (weeks + 7) * b + 24);
  return frame(
    width,
    height,
    `<text x="20" y="33" font-size="15" font-weight="600" fill="${theme.title}">Contributions, last year</text>` +
      `<text x="${width - 20}" y="33" font-size="12" text-anchor="end" fill="${theme.text}">GitHub ${githubTotal} · GitLab ${gitlabTotal}</text>` +
      cells,
  );
};

const main = async () => {
  await mkdir(outDir, { recursive: true });
  await writeFile(
    join(outDir, 'header.svg'),
    headerBanner('Alexander Priadchenko', 'Full-Stack and DevOps Engineer | TypeScript · React · Svelte · Node.js'),
  );
  await writeFile(join(outDir, 'footer.svg'), footerBanner());
  const profile = await rest(`/users/${user}`);
  const repos = (await restAll(`/users/${user}/repos?type=owner`)).filter((repo) => !repo.fork);
  for (const { repo, description } of featured) {
    const data = repos.find((item) => item.name === repo) ?? (await rest(`/repos/${user}/${repo}`));
    await writeFile(join(outDir, `repo-${repo}.svg`), repoCard(data, description ?? data.description));
  }
  // Without a token the language breakdown would exceed the 60 requests an hour.
  const bytes = new Map();
  for (const repo of token ? repos : []) {
    const languages = await rest(`/repos/${user}/${repo.name}/languages`);
    for (const [name, size] of Object.entries(languages)) {
      bytes.set(name, (bytes.get(name) ?? 0) + size);
    }
  }
  const languages = [...bytes].sort((a, b) => b[1] - a[1]).slice(0, 6);
  const stats = {
    repos: profile.public_repos,
    stars: repos.reduce((sum, repo) => sum + repo.stargazers_count, 0),
    followers: profile.followers,
    contributions: await contributionsLastYear(),
    languages,
  };
  await writeFile(join(outDir, 'stats.svg'), statsCard(stats));
  const [github, gitlab] = await Promise.all([githubCalendar(), gitlabCalendar()]);
  await writeFile(join(outDir, 'isocalendar.svg'), isoCalendar(github, gitlab));
  console.log(`wrote ${featured.length} repo cards and stats into ${outDir}`);
};

await main();
