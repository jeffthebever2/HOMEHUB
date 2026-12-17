/*
 * Liquid Glass for HomeHub.
 *
 * Real refraction, not a blur with a border: each piece of glass gets its own
 * displacement map, drawn for its size and corner radius, that bends what is
 * behind it the way a curved glass edge does (a bezel profile traced with
 * Snell's law at an index of 1.5), splits the colours a little at the rim, and
 * a lit rim drawn as a picture.
 *
 * The lens and rim math is ported from glisse by Kelvin Zhang,
 * https://github.com/0kzh/glisse, MIT License (see liquid-glass.LICENSE.txt).
 * HomeHub has no React, so this keeps only the backdrop lens and the rim, in
 * plain JavaScript.
 *
 * Bending the backdrop needs backdrop-filter: url(), which only Chromium has.
 * Elsewhere the glass keeps its frost, tint and lit rim and bends nothing.
 *
 * Glass is whatever matches SELECTOR. The CSS in apple.css styles it; this
 * file only sets --lg-filter (the lens) and --lg-rim (the rim picture).
 */
(function () {
  'use strict';

  const SELECTOR = [
    '.astryx-side-nav',
    '.hub-rail-menu',
    '.modal-overlay > .card',
    '.who-sheet > .card',
    '.standby-panel',
    '.glass-panel',
    '.lg-glass'
  ].join(',');

  const ua = navigator.userAgent;
  const bends = /Chrom(e|ium)\//.test(ua) && !/(iPhone|iPad|iPod)/.test(ua) && !/Firefox\//.test(ua);
  const reduce = () => matchMedia('(prefers-reduced-transparency: reduce)').matches;
  document.documentElement.classList.toggle('lg-bends', bends);

  // glisse's glass: a bezel about 30% of the short side deep (at most 36px),
  // bent twice its depth, colours split by 0.6.
  const GLASS = { strength: 2, depth: 0.3, maxDepth: 36, dispersion: 0.6 };
  const RIM_WIDTH = 1.22;
  const EDGE_WIDTH = 0.5;
  const SVGNS = 'http://www.w3.org/2000/svg';
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

  // ── Shape ────────────────────────────────────────────────────

  /** Where a point stands against the edge of a rounded rectangle centred on 0,0. */
  function edgeOf(x, y, hw, hh, r, out) {
    const qx = Math.abs(x) - hw + r;
    const qy = Math.abs(y) - hh + r;
    if (qx > 0 && qy > 0) {
      const len = Math.hypot(qx, qy);
      out.distance = len - r; out.x = qx / len; out.y = qy / len;
    } else if (qx > qy) { out.distance = qx - r; out.x = 1; out.y = 0; }
    else { out.distance = qy - r; out.x = 0; out.y = 1; }
  }

  function distance(x, y, hw, hh, r) {
    const qx = Math.abs(x) - hw + r;
    const qy = Math.abs(y) - hh + r;
    return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
  }

  // How far light bends across a convex bezel, sampled once: the surface rises
  // as a squircle quarter, and each ray refracts into glass of index 1.5.
  const BEZEL = (() => {
    const s = new Float32Array(256); let most = 0;
    for (let i = 0; i < s.length; i++) {
      const t = Math.max(0.004, i / (s.length - 1));
      const surface = (1 - (1 - t) ** 4) ** 0.25;
      const incident = Math.atan((1 - t) ** 3 / surface ** 3);
      const refracted = Math.asin(Math.sin(incident) / 1.5);
      s[i] = Math.tan(incident - refracted) * (0.6 + surface);
      most = Math.max(most, s[i]);
    }
    return s.map(v => v / most);
  })();
  function bezel(t) {
    const at = clamp(t, 0, 1) * (BEZEL.length - 1);
    const lo = Math.floor(at), a = BEZEL[lo];
    return a + (BEZEL[Math.min(lo + 1, BEZEL.length - 1)] - a) * (at - lo);
  }

  function shapeOf(el) {
    const width = el.offsetWidth, height = el.offsetHeight;
    if (!width || !height) return null;
    const c = getComputedStyle(el).borderTopLeftRadius;
    const radius = Math.min(width / 2, height / 2,
      c.endsWith('%') ? Math.min(width, height) * parseFloat(c) / 100 : parseFloat(c) || 0);
    return { width, height, radius };
  }

  // ── Maps ─────────────────────────────────────────────────────

  const pngs = new Map();
  function png(key, columns, rows, data) {
    let url = pngs.get(key);
    if (url) return url;
    const canvas = document.createElement('canvas');
    canvas.width = columns; canvas.height = rows;
    const ctx = canvas.getContext('2d');
    const img = ctx.createImageData(columns, rows);
    img.data.set(data); ctx.putImageData(img, 0, 0);
    url = canvas.toDataURL();
    if (pngs.size > 48) pngs.delete(pngs.keys().next().value);
    pngs.set(key, url);
    return url;
  }

  /** The lens: red pulls across, green pulls down, grey where nothing bends. */
  function lensMap({ width, height, radius }, density) {
    const columns = Math.max(1, Math.round(width * density));
    const rows = Math.max(1, Math.round(height * density));
    const data = new Uint8ClampedArray(columns * rows * 4);
    const hw = width / 2, hh = height / 2;
    const r = clamp(radius, 0, Math.min(hw, hh));
    const depth = Math.min(GLASS.depth * Math.min(width, height), GLASS.maxDepth);
    const round = clamp(Math.max(r, depth), 0, Math.min(hw, hh));
    for (let row = 0; row < rows; row++) {
      for (let col = 0; col < columns; col++) {
        const i = (row * columns + col) * 4;
        const x = (col + 0.5) / columns * width - hw;
        const y = (row + 0.5) / rows * height - hh;
        const edge = distance(x, y, hw, hh, r);
        let px = 0, py = 0, amount = 0;
        if (edge < 0 && depth > 0 && -edge < depth) {
          const qx = Math.abs(x) - hw + round;
          const qy = Math.abs(y) - hh + round;
          if (qx > 0 && qy > 0) {
            const len = Math.hypot(qx, qy);
            px = Math.sign(x) * qx / len; py = Math.sign(y) * qy / len;
          } else if (qx > qy) px = Math.sign(x);
          else py = Math.sign(y);
          amount = bezel(-edge / depth);
        }
        data[i] = Math.round((0.5 - 0.5 * px * amount) * 255);
        data[i + 1] = Math.round((0.5 - 0.5 * py * amount) * 255);
        data[i + 2] = 128;
        data[i + 3] = 255;
      }
    }
    return { columns, rows, data, depth };
  }

  /** The rim: light along the edge where it faces the light, over a thin edge line. */
  function rimMap({ width, height, radius }, shine, density, edgeRGBA) {
    const columns = Math.max(1, Math.round(width * density));
    const rows = Math.max(1, Math.round(height * density));
    const data = new Uint8ClampedArray(columns * rows * 4);
    const hw = width / 2, hh = height / 2;
    const corner = clamp(radius, 0, Math.min(hw, hh));
    const half = 0.5 / density;
    const at = { distance: 0, x: 0, y: 0 };
    const band = 2 * RIM_WIDTH + 2 / density;
    for (let row = 0; row < rows; row++) {
      const y = (row + 0.5) / rows * height - hh;
      const down = hh - Math.abs(y);
      const inner = down > band ? hw - Math.max(band, down < corner ? corner : 0) : 0;
      const from = inner > 0 ? Math.ceil((hw - inner) / width * columns) : columns;
      const to = columns - from;
      for (let col = 0; col < columns; col++) {
        if (col === from && to > from) col = to;
        const x = (col + 0.5) / columns * width - hw;
        edgeOf(x, y, hw, hh, corner, at);
        const d = -at.distance;
        if (d < -half || d > 2 * RIM_WIDTH) continue;
        const nx = Math.sign(x) * at.x, ny = Math.sign(y) * at.y;
        const facing = Math.abs(nx + ny);
        const along = Math.max(0, d) / (RIM_WIDTH * Math.sqrt(Math.max(1, facing)));
        const cover = clamp((d + half) * density, 0, 1);
        const lined = clamp((Math.min(EDGE_WIDTH, d + half) - Math.max(0, d - half)) * density, 0, 1);
        const light = along < 1 ? shine * Math.min(1, facing) ** 1.5 * (1 - along ** 1.5) * cover : 0;
        const line = edgeRGBA[3] * lined * (1 - light);
        const alpha = light + line;
        if (alpha <= 0) continue;
        const i = (row * columns + col) * 4;
        for (let c = 0; c < 3; c++) data[i + c] = Math.round((255 * light + edgeRGBA[c] * line) / alpha);
        data[i + 3] = Math.round(255 * alpha);
      }
    }
    return { columns, rows, data };
  }

  let palette;
  function rgba(colour) {
    palette = palette || document.createElement('canvas').getContext('2d');
    palette.fillStyle = '#0000'; palette.fillStyle = colour || '#0000';
    const v = String(palette.fillStyle);
    if (v.startsWith('#')) return [1, 3, 5].map(a => parseInt(v.slice(a, a + 2), 16)).concat(1);
    const [r = 0, g = 0, b = 0, a = 1] = (v.match(/[\d.]+/g) || []).map(Number);
    return [r, g, b, a];
  }

  // ── Filters ──────────────────────────────────────────────────

  let defs;
  function container() {
    if (defs && defs.isConnected) return defs;
    const root = document.createElementNS(SVGNS, 'svg');
    root.setAttribute('width', '0'); root.setAttribute('height', '0');
    root.setAttribute('aria-hidden', 'true');
    root.style.cssText = 'position:absolute;width:0;height:0;pointer-events:none';
    defs = document.createElementNS(SVGNS, 'defs');
    root.append(defs);
    document.body.append(root);
    return defs;
  }
  const node = (name, attrs) => {
    const n = document.createElementNS(SVGNS, name);
    for (const k in attrs) n.setAttribute(k, String(attrs[k]));
    return n;
  };

  let made = 0;
  /** One filter per size: the backdrop pulled by the map, once per colour, each a touch further. */
  function lensFilter(shape, mapUrl, reach) {
    const id = 'lg-lens-' + (made++);
    const f = node('filter', {
      id, x: 0, y: 0, width: shape.width, height: shape.height,
      filterUnits: 'userSpaceOnUse', primitiveUnits: 'userSpaceOnUse', 'color-interpolation-filters': 'sRGB'
    });
    f.append(node('feImage', { href: mapUrl, x: 0, y: 0, width: shape.width, height: shape.height, preserveAspectRatio: 'none', result: 'map' }));
    const spectrum = [1 + 0.2 * GLASS.dispersion, 1 + 0.1 * GLASS.dispersion, 1];
    const keep = ['1 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 1 0', '0 0 0 0 0  0 1 0 0 0  0 0 0 0 0  0 0 0 1 0', '0 0 0 0 0  0 0 0 0 0  0 0 1 0 0  0 0 0 1 0'];
    spectrum.forEach((k, i) => {
      f.append(node('feDisplacementMap', { in: 'SourceGraphic', in2: 'map', scale: (reach * k).toFixed(2), xChannelSelector: 'R', yChannelSelector: 'G', result: 'ray' + i }));
      f.append(node('feColorMatrix', { in: 'ray' + i, type: 'matrix', values: keep[i], result: 'ch' + i }));
    });
    f.append(node('feComposite', { in: 'ch0', in2: 'ch1', operator: 'arithmetic', k2: 1, k3: 1, result: 'rg' }));
    f.append(node('feComposite', { in: 'rg', in2: 'ch2', operator: 'arithmetic', k2: 1, k3: 1 }));
    container().append(f);
    return f;
  }

  // ── Fitting ──────────────────────────────────────────────────

  const fitted = new WeakMap();
  const filters = new Map();

  function fit(el) {
    const shape = shapeOf(el);
    if (!shape) return;
    const style = getComputedStyle(el);
    const density = Math.min(window.devicePixelRatio || 1, 2);
    const shine = clamp(parseFloat(style.getPropertyValue('--lg-rim-shine')) || 0.3, 0, 1);
    const edgeColour = style.getPropertyValue('--lg-edge').trim();
    const key = [shape.width, shape.height, Math.round(shape.radius), density, shine, edgeColour].join('|');
    if (fitted.get(el) === key) return;
    fitted.set(el, key);

    const rim = rimMap(shape, shine, density, rgba(edgeColour));
    el.style.setProperty('--lg-rim', `url("${png('rim|' + key, rim.columns, rim.rows, rim.data)}")`);
    el.setAttribute('data-rim', '');

    if (!bends || reduce() || el.closest('[data-lg-flat]')) { el.style.removeProperty('--lg-filter'); return; }
    const lensKey = [shape.width, shape.height, Math.round(shape.radius), density].join('|');
    let f = filters.get(lensKey);
    if (!f || !f.isConnected) {
      const map = lensMap(shape, density);
      f = lensFilter(shape, png('lens|' + lensKey, map.columns, map.rows, map.data), GLASS.strength * map.depth);
      filters.set(lensKey, f);
      if (filters.size > 40) { const [k, old] = filters.entries().next().value; old.remove(); filters.delete(k); }
    }
    el.style.setProperty('--lg-filter', `url("#${f.id}")`);
  }

  let pending = new Set(), raf = 0;
  function queue(el) {
    pending.add(el);
    if (!raf) raf = requestAnimationFrame(() => {
      raf = 0;
      const list = [...pending]; pending = new Set();
      list.forEach(e => { if (e.isConnected) fit(e); });
    });
  }

  const sizes = new ResizeObserver(entries => entries.forEach(e => queue(e.target)));
  const seen = new WeakSet();
  function adopt(root) {
    const list = root.matches?.(SELECTOR) ? [root] : [];
    root.querySelectorAll?.(SELECTOR).forEach(e => list.push(e));
    list.forEach(el => {
      if (!seen.has(el)) { seen.add(el); el.classList.add('lg'); sizes.observe(el); }
      queue(el);
    });
  }

  function start() {
    adopt(document.body);
    new MutationObserver(records => {
      for (const r of records) r.addedNodes.forEach(n => { if (n.nodeType === 1) adopt(n); });
    }).observe(document.body, { childList: true, subtree: true });
    // Theme changes repaint the rim in the new edge colour.
    new MutationObserver(() => document.querySelectorAll('.lg').forEach(el => { fitted.delete(el); queue(el); }))
      .observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'class'], subtree: false });
  }

  window.HubGlass = { refit: (el) => { if (el) { fitted.delete(el); queue(el); } else adopt(document.body); }, bends };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
