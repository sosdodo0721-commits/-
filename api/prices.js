const { SNAPSHOT_STOCKS } = require('./_snapshot');

const USER_AGENT =
  'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36';

function parseNum(v, fallback = 0) {
  if (v === null || v === undefined) return fallback;
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  const cleaned = String(v).replace(/[^0-9.+-]/g, '');
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : fallback;
}

function nowKst() {
  try {
    return new Date().toLocaleString('sv-SE', { timeZone: 'Asia/Seoul' }).replace('T', ' ');
  } catch {
    return new Date().toISOString().slice(0, 19).replace('T', ' ');
  }
}

function buildFallback(message) {
  const stocks = SNAPSHOT_STOCKS.map((s) => {
    const start = s.daily && s.daily.length ? s.daily[0] : 0;
    const periodPct = start > 0 ? Number((((s.price - start) / start) * 100).toFixed(2)) : 0;
    return { ...s, periodPct, source: 'snapshot' };
  });
  return {
    status: 'fallback',
    updatedAt: nowKst(),
    marketStatus: 'SNAPSHOT',
    liveCount: 0,
    totalCount: stocks.length,
    message,
    stocks,
  };
}

module.exports = async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  res.setHeader('Cache-Control', 'no-store');
  if (req.method === 'OPTIONS') return res.status(204).end();

  const codes = SNAPSHOT_STOCKS.map((s) => s.ticker).join(',');
  const url = `https://polling.finance.naver.com/api/realtime/domestic/stock/${codes}`;

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 6000);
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
    const raw = await resp.json();
    const datas = Array.isArray(raw && raw.datas) ? raw.datas : [];
    if (!datas.length) {
      return res.status(200).json(buildFallback('응답 데이터가 비어 있어 스냅샷을 표시합니다.'));
    }

    const liveMap = new Map();
    let marketStatus = 'CLOSE';
    for (const row of datas) {
      const code = row.itemCode || row.stockCode || row.symbolCode;
      const price = parseNum(row.closePrice, 0);
      if (!code || price <= 0) continue;
      if (String(row.marketStatus || '').toUpperCase() === 'OPEN') marketStatus = 'OPEN';
      const tradedAt = String(row.localTradedAt || '').slice(0, 16).replace('T', ' ');
      liveMap.set(code, {
        price: Math.round(price),
        change: Math.round(parseNum(row.compareToPreviousClosePrice, 0)),
        changePct: Number(parseNum(row.fluctuationsRatio, 0).toFixed(2)),
        open: Math.round(parseNum(row.openPrice, 0)),
        high: Math.round(parseNum(row.highPrice, 0)),
        low: Math.round(parseNum(row.lowPrice, 0)),
        volume: Math.round(parseNum(row.accumulatedTradingVolume, 0)),
        snapshotTime: tradedAt,
      });
    }

    if (!liveMap.size) {
      return res.status(200).json(buildFallback('유효한 시세가 없어 스냅샷을 표시합니다.'));
    }

    const stocks = SNAPSHOT_STOCKS.map((base) => {
      const live = liveMap.get(base.ticker);
      const item = { ...base };
      if (live) {
        item.price = live.price;
        item.change = live.change;
        item.changePct = live.changePct;
        item.prevClose = live.price - live.change;
        if (live.open > 0) item.open = live.open;
        if (live.high > 0) item.high = live.high;
        if (live.low > 0) item.low = live.low;
        if (live.volume > 0) item.volume = live.volume;
        if (live.snapshotTime) item.snapshotTime = live.snapshotTime;
        if (Array.isArray(item.daily) && item.daily.length) {
          const d = item.daily.slice();
          d[d.length - 1] = live.price;
          item.daily = d;
        }
        item.source = 'live';
      } else {
        item.source = 'snapshot';
      }
      const start = item.daily && item.daily.length ? item.daily[0] : 0;
      item.periodPct = start > 0 ? Number((((item.price - start) / start) * 100).toFixed(2)) : 0;
      return item;
    });

    return res.status(200).json({
      status: 'live',
      updatedAt: nowKst(),
      marketStatus,
      liveCount: liveMap.size,
      totalCount: stocks.length,
      message: `네이버 금융 실시간 연동 (${liveMap.size}/${stocks.length}종목)`,
      stocks,
    });
  } catch (err) {
    return res.status(200).json(buildFallback(`실시간 조회 실패 (${err.name || 'Error'}) · 스냅샷 표시 중`));
  }
};
