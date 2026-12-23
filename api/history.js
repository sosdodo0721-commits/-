const { DEFAULT_LABELS, SNAPSHOT_STOCKS } = require('./_snapshot');

const USER_AGENT =
  'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36';

function parseNum(v, fallback = 0) {
  if (v === null || v === undefined) return fallback;
  const n = Number(String(v).replace(/[^0-9.+-]/g, ''));
  return Number.isFinite(n) ? n : fallback;
}

module.exports = async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  res.setHeader('Cache-Control', 'no-store');
  if (req.method === 'OPTIONS') return res.status(204).end();

  const code = String((req.query && req.query.code) || '').trim();
  const base = SNAPSHOT_STOCKS.find((s) => s.ticker === code);
  if (!base) {
    return res.status(400).json({ status: 'error', message: '알 수 없는 종목 코드' });
  }

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 6000);
    const url = `https://m.stock.naver.com/api/stock/${encodeURIComponent(code)}/price?pageSize=12&page=1`;
    const resp = await fetch(url, {
      headers: {
        'User-Agent': USER_AGENT,
        Accept: 'application/json, text/plain, */*',
        Referer: 'https://m.stock.naver.com/',
      },
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const rows = await resp.json();
    if (!Array.isArray(rows) || !rows.length) throw new Error('empty');

    const parsed = rows
      .slice()
      .reverse()
      .map((r) => {
        const dt = String(r.localTradedAt || '');
        const close = Math.round(parseNum(r.closePrice, 0));
        if (!dt || close <= 0) return null;
        return { label: dt.length >= 10 ? dt.slice(5, 10).replace('-', '/') : dt, close };
      })
      .filter(Boolean);

    if (!parsed.length) throw new Error('no valid bars');

    return res.status(200).json({
      status: 'live',
      ticker: code,
      dailyLabels: parsed.map((p) => p.label),
      daily: parsed.map((p) => p.close),
    });
  } catch {
    return res.status(200).json({
      status: 'fallback',
      ticker: code,
      dailyLabels: base.dailyLabels || DEFAULT_LABELS,
      daily: base.daily || [],
    });
  }
};
