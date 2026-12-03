/* kevinbao.com: flight instruments
 *
 * Scrolling the page is the flight. Every [data-alt] element is a waypoint
 * with an altitude (ft) and a heading (deg). The scroll position is mapped
 * onto that route, and everything on screen is read off the same point:
 * altitude, vario, heading, wind, the flown track and the glider on it.
 */
(() => {
  'use strict';

  const doc = document;
  const hud = doc.querySelector('.hud');
  const route = doc.querySelector('.route');
  if (!hud || !route) return;

  const $$ = (sel, ctx = doc) => Array.from(ctx.querySelectorAll(sel));
  const make = (tag, cls, html = '') => {
    const node = doc.createElement(tag);
    node.className = cls;
    node.innerHTML = html;
    return node;
  };
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  const lerp = (a, b, t) => a + (b - a) * t;
  const wrap360 = (deg) => ((deg % 360) + 360) % 360;
  // from heading a towards heading b, the short way round
  const turn = (a, b, t) => wrap360(a + ((((b - a) % 360) + 540) % 360 - 180) * t);
  const pad = (n, width = 2) => String(n).padStart(width, '0');
  const feet = (alt) => String(Math.round(alt / 10) * 10);
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;

  /* ---------- Instruments ---------- */

  const DEG = 3;      // heading tape: px per degree (matches base.css)
  const FT = 0.1;     // altitude tape: px per foot (matches base.css)

  const strip = make('div', 'hud__inst', `
    <div class="inst inst--wpt"><span class="inst__k" data-i="leg"></span><b class="inst__v" data-i="wpt"></b></div>
    <div class="inst inst--hdg"><div class="hdgtape"><div data-i="compass"></div></div><span class="inst__k">Hdg</span><b class="inst__v" data-i="hdg"></b></div>
    <div class="inst inst--wind"><i class="vane" data-i="vane"></i><span class="inst__k">Wind <small>kt</small></span><b class="inst__v" data-i="wind"></b></div>
    <div class="inst inst--alt"><span class="inst__k">Alt <small>ft</small></span><b class="inst__v" data-i="alt"></b></div>
    <div class="inst inst--vario"><span class="inst__k">Vario <small>m/s</small></span><b class="inst__v" data-i="vario"></b></div>`);
  const tape = make('aside', 'alttape', `
    <div class="alttape__win"><div class="alttape__scale" data-i="scale"></div></div>
    <p class="alttape__box"><b data-i="alt2"></b><small>ft</small></p>
    <div class="alttape__vsi"><i data-i="up"></i><i data-i="down"></i></div>
    <p class="alttape__vario"><b data-i="vario2"></b><small>m/s</small></p>`);
  strip.setAttribute('aria-hidden', 'true');
  tape.setAttribute('aria-hidden', 'true');
  hud.append(strip);
  doc.body.append(tape);

  const ui = {};
  const collect = (ctx) => $$('[data-i]', ctx).forEach((node) => { ui[node.dataset.i] = node; });
  collect(strip);
  collect(tape);

  for (let deg = -180; deg <= 540; deg += 30) {
    const bearing = wrap360(deg);
    const label = make('span', '', bearing % 90 ? pad(bearing / 10) : 'NESW'[bearing / 90]);
    label.style.left = (deg + 180) * DEG + 'px';
    ui.compass.append(label);
  }
  for (let alt = 0; alt <= 8000; alt += 500) {
    const label = make('span', '', alt);
    label.style.bottom = alt * FT + 'px';
    ui.scale.append(label);
  }

  // only touch the DOM when a readout actually changes
  const shown = {};
  const put = (key, text) => {
    if (shown[key] !== text) ui[key].textContent = shown[key] = text;
  };
  const move = (key, transform) => {
    if (shown[key + '~'] !== transform) ui[key].style.transform = shown[key + '~'] = transform;
  };

  /* ---------- Route and flight path ---------- */

  const stops = $$('[data-alt]');
  const svg = doc.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('class', 'track');
  svg.setAttribute('aria-hidden', 'true');
  svg.innerHTML = '<path/><path/>';
  const [plan, flown] = svg.children;
  ui.glider = make('i', 'glider');
  route.prepend(svg);
  route.append(ui.glider);

  let pts = [];      // waypoints: { el, y (page px), alt, hdg }
  let line = [];     // flight path samples: { y (along the route), x, py (as drawn), len }
  let top = 0;
  let vh = 0;
  let maxScroll = 0;
  let settle = true; // the layout moved: don't read that as lift

  function measure() {
    const sy = window.scrollY;
    vh = window.innerHeight;
    maxScroll = Math.max(0, doc.documentElement.scrollHeight - vh);
    top = route.getBoundingClientRect().top + sy;
    pts = stops.map((el) => {
      const box = (el.querySelector('.wpt__tag') || el).getBoundingClientRect();
      return { el, y: box.top + sy + box.height / 2, alt: +el.dataset.alt, hdg: +el.dataset.hdg };
    });
    if (pano.visor) pano.span = pano.visor.offsetHeight - hud.offsetHeight;
    drawTrack();
    settle = true;
    request();
  }

  function drawTrack() {
    const radius = parseFloat(getComputedStyle(route).getPropertyValue('--coil')) || 7;
    let len = 0;
    let last;
    line = [];
    const add = (y, x = 0, dy = 0) => {
      const p = { y, x, py: y + dy, len };
      if (last) p.len = len += Math.hypot(p.x - last.x, p.py - last.py);
      line.push(last = p);
    };
    pts.forEach((a, i) => {
      const b = pts[i + 1];
      const y = a.y - top;
      add(y);
      if (!b || b.alt - a.alt < 150) return;
      // a climb: circle in the thermal for a few turns before gliding on
      const room = b.y - a.y - 26;
      const turns = clamp(Math.floor(room / 30), 0, 4);
      const pitch = Math.min(room / turns, 34);
      for (let n = 1; n <= turns * 24; n++) {
        const angle = n / 24 * 2 * Math.PI;
        add(y + 14 + pitch * n / 24, -radius * (1 - Math.cos(angle)), radius * Math.sin(angle));
      }
    });
    const d = line.map((p, i) => (i ? 'L' : 'M') + p.x.toFixed(1) + ' ' + p.py.toFixed(1)).join('');
    plan.setAttribute('d', d);
    flown.setAttribute('d', d);
  }

  // where the flight path is, y pixels along the route
  function along(y) {
    let lo = 0;
    let hi = line.length - 1;
    if (y <= line[lo].y) return line[lo];
    if (y >= line[hi].y) return line[hi];
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (line[mid].y <= y) lo = mid; else hi = mid;
    }
    const a = line[lo];
    const b = line[hi];
    const t = (y - a.y) / (b.y - a.y);
    return { x: lerp(a.x, b.x, t), py: lerp(a.py, b.py, t), len: lerp(a.len, b.len, t) };
  }

  /* ---------- The flight ---------- */

  const pano = { on: false, yaw: 160, span: 1 };
  const log = doc.querySelector('[data-flight-log]');
  let raf = 0;
  let clock = 0;
  let lastAlt = 0;
  let vario = 0;
  let leg = -1;
  let liftoff = 0;

  function request() {
    raf = raf || requestAnimationFrame(frame);
  }

  function frame(now) {
    raf = 0;
    const sy = window.scrollY;
    // The reading line sweeps from the top of the viewport to the bottom as
    // the page scrolls, so the flight starts at launch and ends at the LZ.
    const y = sy + vh * (maxScroll ? clamp(sy / maxScroll, 0, 1) : 0);

    let i = 0;
    while (i < pts.length - 2 && pts[i + 1].y <= y) i++;
    const a = pts[i];
    const b = pts[i + 1];
    const t = clamp((y - a.y) / (b.y - a.y), 0, 1);
    const at = t < 1 ? i : i + 1;
    const alt = lerp(a.alt, b.alt, t);
    let hdg = turn(a.hdg, b.hdg, t);

    // vario: rate of climb in scroll time, squashed into a paraglider's range
    const dt = clamp((now - clock) / 1000, 0.004, 0.1);
    clock = now;
    if (settle) lastAlt = alt;
    settle = false;
    const lift = 5.5 * Math.tanh((alt - lastAlt) / dt * 0.3048 / 600);
    lastAlt = alt;
    vario = calm ? lift : lerp(vario, lift, 1 - Math.exp(-dt / 0.18));
    if (Math.abs(vario) < 0.05 && !lift) vario = 0;

    // at launch the heading is wherever the panorama is looking
    if (pano.on) {
      pano.read();
      const u = clamp(sy / pano.span, 0, 1);
      hdg = turn(pano.yaw, hdg, u * u * (3 - 2 * u));
    }

    // wind picks up and veers with height
    const windFrom = wrap360(202 + (alt - 180) * 0.0085);
    const windKt = 4 + (alt - 180) * 0.0019;

    const altText = feet(alt);
    put('alt', altText);
    put('alt2', altText);
    move('scale', `translate3d(0,${(alt * FT).toFixed(1)}px,0)`);

    const tenths = Math.round(vario * 10);
    const varioText = (tenths > 0 ? '+' : tenths < 0 ? '\u2212' : ' ') + (Math.abs(tenths) / 10).toFixed(1);
    put('vario', varioText);
    put('vario2', varioText);
    move('up', `scaleY(${clamp(vario / 5, 0, 1).toFixed(3)})`);
    move('down', `scaleY(${clamp(-vario / 5, 0, 1).toFixed(3)})`);
    const mood = tenths > 0 ? 'climb' : tenths < 0 ? 'sink' : '';
    if (shown.mood !== mood) doc.documentElement.dataset.vario = shown.mood = mood;

    put('hdg', pad(Math.round(hdg) % 360, 3) + '\u00b0');
    move('compass', `translate3d(${(-(hdg + 180) * DEG).toFixed(1)}px,0,0)`);
    put('wind', pad(Math.round(windFrom) % 360, 3) + '\u00b0/' + pad(Math.round(windKt)));
    move('vane', `rotate(${(windFrom - hdg).toFixed(1)}deg)`);

    if (leg !== at) {
      leg = at;
      pts.forEach((p, n) => {
        p.el.classList.toggle('is-passed', n < at);
        p.el.classList.toggle('is-active', n === at);
      });
      put('leg', `Wpt ${pad(at + 1)}/${pad(pts.length)}`);
      put('wpt', pts[at].el.dataset.wpt);
    }

    const here = along(y - top);
    const dash = here.len.toFixed(1) + ' 99999';
    if (shown.dash !== dash) flown.style.strokeDasharray = shown.dash = dash;
    move('glider', `translate3d(${here.x.toFixed(1)}px,${here.py.toFixed(1)}px,0)`);

    // the logbook entry, written on touchdown
    if (!liftoff && sy > 2) liftoff = now;
    const down = liftoff > 0 && at === pts.length - 1;
    if (log && shown.down !== down) {
      shown.down = down;
      const secs = Math.round((now - liftoff) / 1000);
      const peak = Math.max(...pts.map((p) => p.alt));
      if (down) log.textContent = `Airtime ${pad(Math.floor(secs / 60))}:${pad(secs % 60)} \u00b7 Max alt ${peak} ft`;
      log.hidden = !down;
    }

    if (vario || pano.on) request();
  }

  /* ---------- Launch view (index) ---------- */

  const panorama = doc.getElementById('panorama');
  if (panorama && window.pannellum) {
    const visor = panorama.parentElement;
    const spin = calm ? 0 : -2;
    const viewer = window.pannellum.viewer(panorama, Object.assign({
      type: 'equirectangular',
      panorama: 'https://assets.kevinbao.com/bridge_pano.avif',
      autoLoad: true,
      yaw: 160,
      pitch: -35,
      mouseZoom: 'fullscreenonly', // the wheel flies the page
    }, spin && { autoRotate: spin, autoRotateInactivityDelay: 5000 }));

    const overlay = make('div', 'visor__hud', `
      <p class="visor__note"><b>Launch view 360\u00b0</b><span class="by-mouse">Drag to look around</span><span class="by-touch">Swipe sideways to look around</span><span class="by-keys">Arrow keys to look around</span><span data-i="look"></span></p>
      <div class="ladder"></div>
      <svg class="reticle" viewBox="0 0 54 22"><circle cx="27" cy="14" r="6"/><path d="M0 14h21M33 14h21M27 8V1"/></svg>`);
    overlay.setAttribute('aria-hidden', 'true');
    visor.append(overlay);
    collect(overlay);

    const ladder = overlay.querySelector('.ladder');
    const rungs = [];
    for (let deg = -80; deg <= 80; deg += 10) {
      const el = make('i', deg ? (deg < 0 ? 'rung rung--below' : 'rung') : 'rung rung--horizon');
      if (deg) el.dataset.deg = Math.abs(deg);
      ladder.append(el);
      rungs.push({ deg, el });
    }

    // Read the view back off the viewer: yaw feeds the heading tape, and the
    // pitch ladder is drawn in the same projection so it sits on the horizon.
    let view = '';
    pano.visor = visor;
    pano.read = () => {
      if (!viewer.isLoaded()) return;
      pano.yaw = wrap360(viewer.getYaw());
      const pitch = viewer.getPitch();
      const focal = visor.clientWidth / 2 / Math.tan(viewer.getHfov() * Math.PI / 360);
      const key = pitch.toFixed(2) + focal.toFixed(1);
      if (key === view) return;
      view = key;
      const sparse = focal * Math.tan(Math.PI / 18) < 80; // a narrow view: a rung every 20 degrees
      rungs.forEach(({ deg, el }) => {
        const off = pitch - deg;
        el.hidden = Math.abs(off) > 60 || (sparse && deg % 20 !== 0);
        el.style.transform = `translate3d(0,${(focal * Math.tan(off * Math.PI / 180)).toFixed(1)}px,0)`;
      });
      put('look', `Pitch ${pitch < 0 ? '\u2212' : '+'}${pad(Math.abs(Math.round(pitch)))}\u00b0`);
    };

    viewer.on('load', () => {
      visor.classList.add('is-live');
      request();
    });

    // name the viewer's own controls
    Object.entries({ 'zoom-in': 'Zoom in', 'zoom-out': 'Zoom out', 'fullscreen-toggle-button': 'Fullscreen' }).forEach(([name, label]) => {
      const control = panorama.querySelector('.pnlm-' + name);
      control.title = label;
      control.setAttribute('role', 'button');
      control.setAttribute('aria-label', label);
    });

    // stop rendering the view once it has scrolled away
    new IntersectionObserver(([entry]) => {
      const on = entry.isIntersecting;
      if (spin && on !== pano.on) {
        const config = viewer.getConfig();
        if (!on) viewer.stopAutoRotate();
        else if (viewer.isLoaded()) viewer.startAutoRotate(spin, viewer.getPitch());
        else config.autoRotate = spin;
        if (on) config.autoRotateInactivityDelay = 5000;
      }
      pano.on = on;
      request();
    }).observe(visor);

    // On touch screens a vertical swipe scrolls the page and a sideways one
    // looks around, so the launch view never traps the scroll.
    let x0 = 0;
    let y0 = 0;
    let axis = '';
    visor.addEventListener('touchstart', (e) => {
      x0 = e.touches[0].clientX;
      y0 = e.touches[0].clientY;
      axis = e.touches.length > 1 || doc.fullscreenElement ? 'x' : '';
    }, { capture: true, passive: true });
    visor.addEventListener('touchmove', (e) => {
      axis = axis || (Math.abs(e.touches[0].clientY - y0) > Math.abs(e.touches[0].clientX - x0) ? 'y' : 'x');
      if (axis === 'y') e.stopPropagation();
    }, { capture: true, passive: true });
  }

  /* ---------- Bio toggle and photo captions (index) ---------- */

  const bio = doc.getElementById('hidden-bio');
  const bioButton = doc.getElementById('expand-bio-btn');
  if (bio && bioButton) {
    bioButton.addEventListener('click', () => {
      const open = bio.classList.toggle('is-open');
      bioButton.setAttribute('aria-expanded', open);
      bioButton.textContent = open ? 'Click to collapse bio' : 'Click to expand bio';
    });
  }

  $$('.frames a').forEach((frame, n) => {
    const caption = make('span', '', `<b>${pad(n + 1)}</b>`);
    caption.setAttribute('aria-hidden', 'true');
    caption.append(frame.querySelector('img').alt);
    frame.append(caption);
  });

  /* ---------- Go ---------- */

  measure();
  new ResizeObserver(measure).observe(route);
  addEventListener('resize', measure);
  addEventListener('load', measure);
  addEventListener('scroll', request, { passive: true });
})();
