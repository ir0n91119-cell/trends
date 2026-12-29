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

  const first = !fs.existsSync('seen.json');
  const seen = new Set(first ? [] : JSON.parse(fs.readFileSync('seen.json', 'utf8')));
  const fresh = [];
  for (const [k, s] of Object.entries(data)) for (const t of s.items) {
    const id = k + ':' + t.title;
    if (!seen.has(id)) { seen.add(id); fresh.push(t); }
  }
  if (fresh.length) {
    const r = await fetch('https://ntfy.sh', {
      method: 'POST',
      body: JSON.stringify({
        topic,
        title: first ? 'البوت اشتغل' : `ترندات جديدة (${fresh.length})`,
        message: fresh.slice(0, 6).map(t => '• ' + t.title).join('\n'),
        click: fresh[0].url
      })
    });
    if (!r.ok) throw new Error('ntfy HTTP ' + r.status);
  }
  fs.writeFileSync('seen.json', JSON.stringify([...seen].slice(-3000)));
}

main().catch(e => { console.error(e); process.exit(1); });
