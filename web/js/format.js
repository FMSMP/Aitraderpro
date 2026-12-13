/* AI Trader Pro — format helpers */
window.F = (function () {
  const FA_ON = () => localStorage.getItem('aitrader_fa') === '1';
  const FA_DIGITS = ['۰','۱','۲','۳','۴','۵','۶','۷','۸','۹'];

  function fa(s) {
    if (!FA_ON()) return String(s);
    return String(s).replace(/[0-9]/g, d => FA_DIGITS[+d]);
  }

  function grouped(v, dec) {
    if (v == null || isNaN(v)) return '—';
    const neg = v < 0;
    const abs = Math.abs(v);
    let s;
    if (dec === undefined) {
      if (abs >= 1000) s = abs.toLocaleString('en-US', { maximumFractionDigits: 2 });
      else if (abs >= 1) s = abs.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 4 });
      else s = abs.toLocaleString('en-US', { minimumFractionDigits: 4, maximumFractionDigits: 6 });
    } else {
      s = abs.toLocaleString('en-US', { minimumFractionDigits: dec, maximumFractionDigits: dec });
    }
    return (neg ? '−' : '') + s;
  }

  return {
    fa,
    money(v, suffix) { return fa(grouped(v, 2)) + (suffix === undefined ? ' $' : suffix); },
    price(v) { return fa(grouped(v)); },
    qty(v) { return fa(grouped(v, 4)); },
    num(v, d) { return fa(grouped(v, d)); },
    pct(v, signed) {
      if (v == null || isNaN(v)) return '—';
      const s = (signed !== false && v > 0 ? '+' : '') + grouped(v, 2) + '٪';
      return fa(s);
    },
    time(iso) {
      if (!iso) return '—';
      try {
        const t = iso.replace('T', ' ').split('.')[0];
        return fa(t.length >= 16 ? t.slice(5, 16) : t);
      } catch (e) { return iso; }
    },
    ago(iso) {
      if (!iso) return '—';
      const d = (Date.now() - new Date(iso).getTime()) / 1000;
      if (isNaN(d)) return '—';
      if (d < 60) return fa(Math.max(1, Math.floor(d)) + ' ثانیه پیش');
      if (d < 3600) return fa(Math.floor(d / 60) + ' دقیقه پیش');
      if (d < 86400) return fa(Math.floor(d / 3600) + ' ساعت پیش');
      return fa(Math.floor(d / 86400) + ' روز پیش');
    },
    clock() {
      const d = new Date();
      const p = n => String(n).padStart(2, '0');
      return fa(p(d.getHours()) + ':' + p(d.getMinutes()) + ':' + p(d.getSeconds()));
    },
    reason(r) {
      return ({
        tp: 'حد سود', sl: 'حد ضرر', manual: 'بستن دستی', emergency: 'توقف اضطراری',
        max_hold: 'پایان مهلت نگهداری', bot_signal: 'سیگنال معکوس', end_of_data: 'پایان داده',
      })[r] || (r || '—');
    },
    side(s) { return s === 'long' ? 'خرید' : s === 'short' ? 'فروش شورت' : '—'; },
    market(m) { return ({ crypto: 'ارز دیجیتال', gold: 'طلا و فلزات', forex: 'فارکس', stocks: 'سهام' })[m] || (m || '—'); },
    tf(t) { return ({ '1m': '۱ دقیقه', '5m': '۵ دقیقه', '15m': '۱۵ دقیقه', '30m': '۳۰ دقیقه', '1h': '۱ ساعته', '4h': '۴ ساعته', '1d': 'روزانه' })[t] || (t || '—'); },
    strategy(s) { return ({ scalping: 'اسکالپ', day: 'معاملات روزانه', swing: 'سوینگ' })[s] || (s || '—'); },
    pair(sym, market) {
      if (!sym) return '—';
      return market === 'crypto' || market === 'gold' ? sym.replace('USDT', '/USDT') : sym;
    },
  };
})();
