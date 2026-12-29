const fs = require('fs');

const GEO = 'IQ';
const YT_KEY = process.env.YT_KEY || ''; // مفتاح YouTube Data API اختياري

async function get(url) {
  const r = await fetch(url, { headers: { 'User-Agent': 'TrendRadar/1.0' }, signal: AbortSignal.timeout(10000) });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  return r;
}

const decode = s => s.replace(/<!\[CDATA\[|\]\]>/g, '')
  .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n))
  .replace(/&quot;/g, '"').replace(/&apos;/g, "'")
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

const sources = {
  google: async () => {
    const xml = await (await get(`https://trends.google.com/trending/rss?geo=${GEO}`)).text();
    return [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)].map(m => {
      const tag = t => decode((m[1].match(new RegExp(`<${t}>([\\s\\S]*?)</${t}>`)) || [])[1] || '');
      const title = tag('title');
      return { title, info: tag('ht:approx_traffic'), url: 'https://www.google.com/search?q=' + encodeURIComponent(title) };
    });
  },
  youtube: async () => {
    if (!YT_KEY) throw new Error('يحتاج مفتاح YT_KEY');
    const j = await (await get(`https://www.googleapis.com/youtube/v3/videos?part=snippet&chart=mostPopular&regionCode=${GEO}&maxResults=20&key=${YT_KEY}`)).json();
    return j.items.map(v => ({ title: v.snippet.title, info: v.snippet.channelTitle, url: 'https://youtu.be/' + v.id }));
  },
  bluesky: async () => {
    const j = await (await get('https://public.api.bsky.app/xrpc/app.bsky.unspecced.getTrendingTopics?limit=20')).json();
    return j.topics.map(t => ({ title: t.displayName || t.topic, info: '', url: new URL(t.link, 'https://bsky.app').href }));
  },
  mastodon: async () => {
    const j = await (await get('https://mastodon.social/api/v1/trends/tags?limit=20')).json();
    return j.map(t => ({ title: '#' + t.name, info: `${t.history?.[0]?.uses || 0} منشور اليوم`, url: t.url }));
  }
};

async function main() {
  const topic = process.env.NTFY_TOPIC;
  if (!topic) throw new Error('NTFY_TOPIC مفقود');
  const names = Object.keys(sources);
  const results = await Promise.allSettled(names.map(n => sources[n]()));
  const data = Object.fromEntries(results.map((r, i) => [names[i],
    r.status === 'fulfilled' ? { items: r.value } : { items: [], error: r.reason.message }]));
  results.forEach((r, i) => r.status === 'rejected' && console.log(names[i], r.reason.message));
  fs.writeFileSync('trends.json', JSON.stringify(data));

  const seen = new Set(fs.existsSync('seen.json') ? JSON.parse(fs.readFileSync('seen.json', 'utf8')) : []);
  // الإشعار لترندات العراق العربية فقط والباقي يبقى بالواجهة
  const iraq = data.google.items.filter(t => /[\u0621-\u064A]/.test(t.title));
  const fresh = iraq.filter(t => !seen.has('google:' + t.title));
  const manual = process.env.GITHUB_EVENT_NAME === 'workflow_dispatch';
  const list = (manual ? iraq : fresh).slice(0, 5);

  if (list.length) {
    const [owner, repo] = (process.env.GITHUB_REPOSITORY || '/').split('/');
    const num = ['1️⃣', '2️⃣', '3️⃣', '4️⃣', '5️⃣'];
    const r = await fetch('https://ntfy.sh', {
      method: 'POST',
      body: JSON.stringify({
        topic,
        title: 'ترند العراق هسه',
        tags: ['fire'],
        message: list.map((t, i) => `\u200F${num[i]}  ${t.title}` + (t.info ? `\n\u200F🔎 ${t.info} بحث` : '')).join('\n\n'),
        click: list[0].url,
        actions: [
          { action: 'view', label: 'ابحث عن الأول', url: list[0].url },
          { action: 'view', label: 'كل الترندات', url: `https://${owner}.github.io/${repo}/` }
        ]
      })
    });
    if (!r.ok) throw new Error('ntfy HTTP ' + r.status);
  }
  iraq.forEach(t => seen.add('google:' + t.title));
  fs.writeFileSync('seen.json', JSON.stringify([...seen].slice(-3000)));
}

main().catch(e => { console.error(e); process.exit(1); });
