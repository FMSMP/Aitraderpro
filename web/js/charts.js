/* AI Trader Pro — canvas charts: candlestick (overlays, volume, crosshair), line, sparkline.
 * Colours are read from CSS variables at draw time, so charts follow the light/dark theme.
 */
window.Charts = (function () {
  function css(name, fallback) {
    const v = getComputedStyle(document.body).getPropertyValue(name).trim();
    return v || fallback;
  }
  const colors = () => ({
    up: css('--up', '#22c55e'), down: css('--down', '#ef4444'), grid: css('--grid', '#1e2637'),
    text: css('--text-dim', '#8c97a8'), gold: css('--warn', '#f5b841'), surface: css('--surface', '#121826'), fg: css('--text', '#e8edf5'),
  });

  function setup(canvas) {
    const dpr = window.devicePixelRatio || 1;
    const rect = canvas.getBoundingClientRect();
    const w = Math.max(10, rect.width), h = Math.max(10, rect.height);
    canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    return { ctx, w, h };
  }

  function fmtNum(v) {
    const abs = Math.abs(v);
    if (abs >= 10000) return v.toLocaleString('en-US', { maximumFractionDigits: 0 });
    if (abs >= 100) return v.toLocaleString('en-US', { maximumFractionDigits: 1 });
    if (abs >= 1) return v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    return v.toLocaleString('en-US', { minimumFractionDigits: 4, maximumFractionDigits: 5 });
  }
  const pad2 = n => String(n).padStart(2, '0');
  function fmtTime(t, daily) {
    const d = new Date(t * 1000);
    return daily ? `${d.getMonth() + 1}/${d.getDate()}` : `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  }

  // keep a redraw closure on each canvas; resize / theme change re-run it
  function bind(canvas, draw) {
    canvas.__draw = draw;
    if (!canvas.__bound) {
      canvas.__bound = true;
      const pos = e => {
        const r = canvas.getBoundingClientRect();
        const p = e.touches && e.touches[0] ? e.touches[0] : e;
        return p.clientX - r.left;
      };
      const move = e => { canvas.__draw(pos(e)); };
      const leave = () => canvas.__draw(null);
      canvas.addEventListener('mousemove', move);
      canvas.addEventListener('touchmove', move, { passive: true });
      canvas.addEventListener('touchstart', move, { passive: true });
      canvas.addEventListener('mouseleave', leave);
      canvas.addEventListener('touchend', leave);
    }
    draw(null);
  }
  function redrawAll() {
    document.querySelectorAll('canvas').forEach(cv => { if (cv.__draw && cv.isConnected) { try { cv.__draw(null); } catch (_) { /* ignore */ } } });
  }
  let rz = null;
  window.addEventListener('resize', () => { clearTimeout(rz); rz = setTimeout(redrawAll, 120); });
  document.addEventListener('atp-theme', () => setTimeout(redrawAll, 30));

  function tooltip(ctx, w, x, y, lines, C) {
    ctx.font = '11px Vazirmatn, sans-serif';
    const tw = Math.max(...lines.map(l => ctx.measureText(l).width)) + 14, th = lines.length * 16 + 8;
    let bx = x + 12; if (bx + tw > w - 4) bx = x - tw - 12;
    const by = Math.max(4, Math.min(y - th / 2, 400));
    ctx.fillStyle = C.surface; ctx.globalAlpha = 0.95; ctx.fillRect(bx, by, tw, th); ctx.globalAlpha = 1;
    ctx.strokeStyle = C.grid; ctx.strokeRect(bx + 0.5, by + 0.5, tw, th);
    ctx.fillStyle = C.fg; ctx.textAlign = 'left';
    lines.forEach((l, i) => ctx.fillText(l, bx + 7, by + 15 + i * 16));
  }

  function candle(canvas, candles, opts) {
    opts = opts || {};
    bind(canvas, function draw(hoverX) {
      const { ctx, w, h } = setup(canvas), C = colors();
      ctx.clearRect(0, 0, w, h);
      if (!candles || candles.length < 2) return;
      let minV = Infinity, maxV = -Infinity;
      candles.forEach(c => { minV = Math.min(minV, c.l); maxV = Math.max(maxV, c.h); });
      (opts.overlays || []).forEach(o => o.values.forEach(v => { if (v != null) { minV = Math.min(minV, v); maxV = Math.max(maxV, v); } }));
      if (opts.last != null) { minV = Math.min(minV, opts.last); maxV = Math.max(maxV, opts.last); }
      const range = (maxV - minV) || 1;
      const padTop = 16, volH = opts.volume === false ? 0 : h * 0.16, padBottom = (volH > 0 ? volH : 0) + 22;
      const chartH = h - padTop - padBottom, y = v => padTop + (maxV - v) / range * chartH;
      const axisW = 62, plotW = w - axisW;
      ctx.font = '10px Vazirmatn, sans-serif'; ctx.textAlign = 'left';
      for (let i = 0; i <= 4; i++) {
        const v = minV + range * i / 4, yy = Math.round(y(v)) + 0.5;
        ctx.strokeStyle = C.grid; ctx.globalAlpha = 0.5; ctx.beginPath(); ctx.moveTo(0, yy); ctx.lineTo(plotW, yy); ctx.stroke(); ctx.globalAlpha = 1;
        ctx.fillStyle = C.text; ctx.fillText(fmtNum(v), plotW + 5, Math.min(h - 2, Math.max(9, yy + 3)));
      }
      const n = candles.length, step = plotW / n, bodyW = Math.max(1.5, step * 0.62);
      const maxVol = Math.max(...candles.map(c => c.v || 0)) || 1;
      const daily = candles.length > 1 && (candles[1].t - candles[0].t) >= 86400;
      // time labels
      ctx.fillStyle = C.text;
      for (let k = 0; k < 5; k++) {
        const idx = Math.min(n - 1, Math.round((n - 1) * k / 4)), x = step * (idx + 0.5);
        const txt = fmtTime(candles[idx].t, daily);
        ctx.fillText(txt, Math.min(Math.max(0, x - ctx.measureText(txt).width / 2), plotW - 30), h - 6);
      }
      candles.forEach((c, i) => {
        const x = step * (i + 0.5), col = c.c >= c.o ? C.up : C.down;
        ctx.strokeStyle = col; ctx.fillStyle = col; ctx.lineWidth = 1.2;
        ctx.beginPath(); ctx.moveTo(x, y(c.h)); ctx.lineTo(x, y(c.l)); ctx.stroke();
        ctx.fillRect(x - bodyW / 2, y(Math.max(c.o, c.c)), bodyW, Math.max(1.2, Math.abs(y(c.o) - y(c.c))));
        if (volH > 0) { const vh = ((c.v || 0) / maxVol) * volH; ctx.globalAlpha = 0.4; ctx.fillRect(x - bodyW / 2, h - 22 - vh, bodyW, vh); ctx.globalAlpha = 1; }
      });
      (opts.overlays || []).forEach(o => {
        ctx.strokeStyle = o.color; ctx.lineWidth = 1.6; ctx.beginPath();
        let started = false;
        o.values.forEach((v, i) => {
          if (v == null || i >= n) { started = false; return; }
          const px = step * (i + 0.5), py = y(v);
          if (!started) { ctx.moveTo(px, py); started = true; } else ctx.lineTo(px, py);
        });
        ctx.stroke();
      });
      if (opts.last != null) {
        const yy = Math.round(y(opts.last)) + 0.5;
        ctx.strokeStyle = C.gold; ctx.setLineDash([7, 5]); ctx.lineWidth = 1.2;
        ctx.beginPath(); ctx.moveTo(0, yy); ctx.lineTo(plotW, yy); ctx.stroke(); ctx.setLineDash([]);
        const txt = fmtNum(opts.last), tw = ctx.measureText(txt).width;
        ctx.fillStyle = C.gold; ctx.fillRect(plotW + 1, yy - 8, tw + 8, 16);
        ctx.fillStyle = '#101828'; ctx.fillText(txt, plotW + 5, yy + 4);
      }
      if (hoverX != null && hoverX >= 0 && hoverX <= plotW) {
        const i = Math.max(0, Math.min(n - 1, Math.floor(hoverX / step))), c = candles[i], x = step * (i + 0.5);
        ctx.strokeStyle = C.text; ctx.setLineDash([3, 3]); ctx.globalAlpha = 0.7;
        ctx.beginPath(); ctx.moveTo(x, padTop); ctx.lineTo(x, h - 22); ctx.stroke(); ctx.setLineDash([]); ctx.globalAlpha = 1;
        const d = new Date(c.t * 1000);
        tooltip(ctx, w, x, y(c.c), [
          `${d.getFullYear()}/${pad2(d.getMonth() + 1)}/${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`,
          `O ${fmtNum(c.o)}   H ${fmtNum(c.h)}`, `L ${fmtNum(c.l)}   C ${fmtNum(c.c)}`, `Vol ${fmtNum(c.v || 0)}`], C);
      }
    });
  }

  function line(canvas, values, opts) {
    opts = opts || {};
    bind(canvas, function draw(hoverX) {
      const { ctx, w, h } = setup(canvas), C = colors();
      ctx.clearRect(0, 0, w, h);
      if (!values || values.length < 2) return;
      let minV = Math.min(...values), maxV = Math.max(...values);
      if (opts.baseline != null) { minV = Math.min(minV, opts.baseline); maxV = Math.max(maxV, opts.baseline); }
      const range = (maxV - minV) || 1, pad = 16, y = v => pad + (maxV - v) / range * (h - pad * 2);
      ctx.font = '10px Vazirmatn, sans-serif'; ctx.textAlign = 'left';
      if (opts.baseline != null) {
        const yy = Math.round(y(opts.baseline)) + 0.5;
        ctx.strokeStyle = C.grid; ctx.setLineDash([5, 5]); ctx.beginPath(); ctx.moveTo(0, yy); ctx.lineTo(w, yy); ctx.stroke(); ctx.setLineDash([]);
      }
      ctx.fillStyle = C.text; ctx.fillText(fmtNum(maxV), 3, 11); ctx.fillText(fmtNum(minV), 3, h - 3);
      const ref = opts.baseline != null ? opts.baseline : values[0];
      const col = opts.color || (values[values.length - 1] >= ref ? C.up : C.down);
      const X = i => w * i / (values.length - 1);
      ctx.beginPath(); values.forEach((v, i) => { i === 0 ? ctx.moveTo(X(i), y(v)) : ctx.lineTo(X(i), y(v)); });
      ctx.lineTo(w, h); ctx.lineTo(0, h); ctx.closePath();
      const g = ctx.createLinearGradient(0, 0, 0, h);
      g.addColorStop(0, col); g.addColorStop(1, col);
      ctx.save(); ctx.globalAlpha = 0.14; ctx.fillStyle = g; ctx.fill(); ctx.restore();
      ctx.beginPath(); values.forEach((v, i) => { i === 0 ? ctx.moveTo(X(i), y(v)) : ctx.lineTo(X(i), y(v)); });
      ctx.strokeStyle = col; ctx.lineWidth = 2; ctx.stroke();
      if (hoverX != null) {
        const i = Math.max(0, Math.min(values.length - 1, Math.round(hoverX / w * (values.length - 1))));
        ctx.strokeStyle = C.text; ctx.setLineDash([3, 3]); ctx.beginPath(); ctx.moveTo(X(i), 0); ctx.lineTo(X(i), h); ctx.stroke(); ctx.setLineDash([]);
        ctx.fillStyle = col; ctx.beginPath(); ctx.arc(X(i), y(values[i]), 4, 0, Math.PI * 2); ctx.fill();
        tooltip(ctx, w, X(i), y(values[i]), [fmtNum(values[i])], C);
      }
    });
  }

  function spark(canvas, values, colorOverride) {
    bind(canvas, function draw() {
      const { ctx, w, h } = setup(canvas), C = colors();
      ctx.clearRect(0, 0, w, h);
      if (!values || values.length < 2) return;
      const minV = Math.min(...values), maxV = Math.max(...values), range = (maxV - minV) || 1;
      ctx.beginPath();
      values.forEach((v, i) => { const x = w * i / (values.length - 1), yy = h - 2 - (v - minV) / range * (h - 4); i === 0 ? ctx.moveTo(x, yy) : ctx.lineTo(x, yy); });
      ctx.strokeStyle = colorOverride || (values[values.length - 1] >= values[0] ? C.up : C.down); ctx.lineWidth = 1.6; ctx.stroke();
    });
  }

  return { candle, line, spark, redrawAll };
})();
