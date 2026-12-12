/*
 * The chat wallpaper's doodles, drawn once instead of in every chat.
 *
 * WhatsApp draws them as a mask: an overlay the size of the conversation,
 * coloured, carrying `mask-image: url(...svg)` inline -- one SVG of 360 stroked
 * paths, repeated every 540x960. A mask is rastered with the layer it masks,
 * and the overlay is a new element in every chat, so every chat opened or
 * switched to triangulates those 360 strokes again, tile by tile. Traced in the
 * GPU process on a 2560x1440 panel at 1.4x: twelve tiles of about 6ms each,
 * 1440 TriangulatingPathOps, 75ms of raster per switch -- and it lands in the
 * middle of the chat's entrance, which stalls for 30-60ms while it runs.
 *
 * So the SVG is drawn once, into a bitmap the size it is shown at on this
 * screen, and the overlay masks with that instead. A bitmap mask is one
 * texture per tile. The pixels are the same ones: the same file, drawn at the
 * same device size, read through the same alpha.
 *
 * The bitmap goes in through an author !important rule keyed on the SVG's own
 * URL, which outranks the inline declaration without touching it -- React
 * owns that style attribute, and a wallpaper that is an image rather than the
 * doodles, or a doodle file this has not drawn yet, matches nothing here and is
 * left exactly as WhatsApp draws it.
 */
'use strict';

const OVERLAY = '[data-testid^="conversation-background"]';
const SVG_MASK = /url\("?([^")]+\.svg(?:\?[^")]*)?)"?\)/;
/* Kept between launches, so the first chat after a start is drawn from the
   bitmap too. Cache Storage takes only http(s) keys; this one never leaves the
   page. */
const CACHE = 'whatsapp-desktop-wallpaper-v1';
const CACHE_KEY = 'https://whatsapp-desktop.invalid/doodle/';
const KEEP = 4;
/* How long a bitmap is painted through its probe before a chat may be drawn
   with it: two frames for the raster to ask for it, and time for a 756x1344
   PNG to be decoded off them. A page that draws no frames -- an account behind
   the one on screen -- is given the time alone. */
const RIPEN_FRAMES = 2;
const RIPEN_MS = 160;
const RIPEN_UNSEEN_MS = 400;

const start = ({ log = () => {}, window: view = window } = {}) => {
  const doc = view.document;
  /* svg url + mask size + scale -> object URL of the bitmap */
  const drawn = new Map();
  const drawing = new Set();
  /* The bitmaps a chat may be drawn with: painted once through a probe, so
     the raster has decoded them. See ripen. */
  const ripe = new Set();
  let sheet = null;
  let publishedAt = 0;

  const keyOf = (url, size, scale) => `${url} ${size} @${scale}`;
  const scaleOf = () => view.devicePixelRatio || 1;
  const now = () => (view.performance && typeof view.performance.now === 'function'
    ? view.performance.now() : Date.now());

  /* The first chat after a start came up without its doodles for its first
     two frames -- measured, the bare dark base and then the pattern, where
     every later chat had it from its first frame. Chromium decodes an image
     the first time it rasters it, off the frame, and draws that frame without
     it; a mask missing is a mask that hides everything. `img.decode()` did not
     change it (measured: the same two frames), because the raster keeps its
     own cache. Painting the mask once did: a single pixel at the corner of the
     window, at almost no alpha, carrying each bitmap at the size the chat
     draws it, and the first chat's first frame had the pattern. */
  const probes = new Map();
  const paintAhead = scale => {
    try { paintEach(scale); } catch (err) { /* the doodles still draw, a frame late */ }
  };
  const paintEach = scale => {
    const parent = doc.body || doc.documentElement;
    if (!parent) return;
    for (const [key, png] of drawn) {
      const [, size, at] = key.split(' ');
      let probe = probes.get(png);
      if (at !== '@' + scale) { if (probe) { probe.remove(); probes.delete(png); } continue; }
      if (!probe) {
        const [width, height] = size.split('x');
        probe = doc.createElement('div');
        probe.setAttribute('aria-hidden', 'true');
        probe.style.cssText = 'position: fixed; left: 0; top: 0; width: 1px; height: 1px; ' +
          'pointer-events: none; background: rgba(0, 0, 0, 0.004); ' +
          `mask-image: url("${png}"); -webkit-mask-image: url("${png}"); ` +
          `mask-size: ${width}px ${height}px; -webkit-mask-size: ${width}px ${height}px;`;
        probes.set(png, probe);
      }
      if (!probe.isConnected) parent.appendChild(probe);
    }
  };

  const publish = () => {
    const head = doc.head || doc.documentElement;
    if (!head) return;
    if (!sheet || !sheet.isConnected) {
      sheet = doc.createElement('style');
      sheet.id = 'whatsapp-desktop-wallpaper';
      head.appendChild(sheet);
    }
    const scale = scaleOf();
    const rules = [];
    paintAhead(scale);
    for (const [key, png] of drawn) {
      const [url, size, at] = key.split(' ');
      if (at !== '@' + scale || !ripe.has(key)) continue;
      /* The size is WhatsApp's, still inline: the bitmap is drawn at that
         size times the screen's scale, so it lands one pixel per pixel. */
      if (!size) continue;
      rules.push(`${OVERLAY}[style*=${JSON.stringify(url)}] {
  mask-image: url("${png}") !important;
  -webkit-mask-image: url("${png}") !important;
}`);
    }
    const text = rules.join('\n');
    if (sheet.textContent !== text) sheet.textContent = text;
    publishedAt = scale;
    ripen(scale);
  };

  /*
   * A bitmap goes under a chat only once it has been painted through its
   * probe. A rule that hands the overlay a bitmap the raster has never seen is
   * a mask with nothing in it for the frames the decode takes, and a mask with
   * nothing in it hides the whole pattern: measured 2026-12-12, a bitmap drawn
   * while the first chat of an account was opening blanked the doodles for
   * three frames a third of a second into its entrance. Kept back until its
   * probe has been on screen, the switch from the SVG to the bitmap is the
   * same pixels from one frame to the next.
   */
  let ripening = 0;
  let generations = 0;
  const ripen = scale => {
    if (ripening) return;
    const waiting = [...drawn.keys()].filter(key => key.endsWith(' @' + scale) && !ripe.has(key));
    if (!waiting.length) return;
    const generation = ripening = ++generations;
    const began = now();
    let frames = 0;
    let unseen = 0;
    const done = () => {
      if (ripening !== generation) return;
      ripening = 0;
      view.clearTimeout?.(unseen);
      for (const key of waiting) if (drawn.has(key)) ripe.add(key);
      publish();
    };
    const frame = () => {
      if (ripening !== generation) return;
      if (++frames < RIPEN_FRAMES || now() - began < RIPEN_MS) view.requestAnimationFrame(frame);
      else done();
    };
    if (typeof view.requestAnimationFrame === 'function') view.requestAnimationFrame(frame);
    unseen = view.setTimeout(done, RIPEN_UNSEEN_MS);
  };

  /* One file, once per scale, off the path of anything moving: fetched from
     WhatsApp's own CDN (it answers this origin's CORS), drawn from a blob so
     the canvas stays readable, encoded off the main thread by toBlob. */
  const draw = async (url, width, height, scale) => {
    const res = await view.fetch(url, { mode: 'cors', credentials: 'omit' });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const source = view.URL.createObjectURL(new view.Blob([await res.text()], { type: 'image/svg+xml' }));
    try {
      const image = new view.Image();
      image.src = source;
      await image.decode();
      const canvas = doc.createElement('canvas');
      canvas.width = Math.round(width * scale);
      canvas.height = Math.round(height * scale);
      canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
      return await new Promise((resolve, reject) =>
        canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('no bitmap')), 'image/png'));
    } finally {
      view.URL.revokeObjectURL(source);
    }
  };

  const idle = fn => typeof view.requestIdleCallback === 'function'
    ? view.requestIdleCallback(fn, { timeout: 1000 }) : view.setTimeout(fn, 200);

  const scan = () => {
    const scale = scaleOf();
    /* A rule restored at document start may have had no head to go in, or
       gone with the html element the parser replaced -- or have been written
       for a scale the page has since left. */
    if (drawn.size && (!sheet || !sheet.isConnected || publishedAt !== scale)) publish();
    else if (drawn.size) paintAhead(scale);
    for (const overlay of doc.querySelectorAll(OVERLAY)) {
      const inline = overlay.getAttribute('style') || '';
      const match = SVG_MASK.exec(inline);
      if (!match) continue;
      const size = /mask-size:\s*([\d.]+)px\s+([\d.]+)px/.exec(inline);
      if (!size) continue;
      const [width, height] = [Number(size[1]), Number(size[2])];
      const key = keyOf(match[1], `${width}x${height}`, scale);
      if (drawn.has(key) || drawing.has(key)) continue;
      drawing.add(key);
      idle(() => {
        draw(match[1], width, height, scale).then(png => {
          /* Painted through its probe first; the rule follows once it has
             been -- see ripen. */
          drawn.set(key, view.URL.createObjectURL(png));
          publish();
          keep(key, png);
          log(`wallpaper: doodles drawn once at ${Math.round(width * scale)}x${Math.round(height * scale)}`);
        }).catch(err => {
          log('wallpaper: doodles left as WhatsApp draws them: ' + err.message);
        }).finally(() => drawing.delete(key));
      });
    }
  };

  const store = () => (view.caches && typeof view.caches.open === 'function')
    ? view.caches.open(CACHE) : Promise.reject(new Error('no cache storage'));

  /* The newest few, the rest let go: a doodle file WhatsApp has replaced is
     not coming back. */
  const keep = (key, png) => store().then(async cache => {
    await cache.put(CACHE_KEY + encodeURIComponent(key),
      new view.Response(png, { headers: { 'content-type': 'image/png' } }));
    const old = await cache.keys();
    for (const request of old.slice(0, Math.max(0, old.length - KEEP))) await cache.delete(request);
  }).catch(() => {});

  /* Everything already drawn, back before the first chat opens -- at every
     scale, not only the one the page has at document start. The zoom is put
     on once the page has loaded, after this has run, so an account's page read
     its scale as 1 here, found nothing for it, and drew its doodles again in
     the middle of its first chat: every launch, in every account but the
     first. publish() picks the ones for the scale the page is drawn at. */
  const restored = store().then(async cache => {
    for (const request of await cache.keys()) {
      const key = decodeURIComponent(request.url.slice(CACHE_KEY.length));
      if (drawn.has(key)) continue;
      const res = await cache.match(request);
      if (res) drawn.set(key, view.URL.createObjectURL(await res.blob()));
    }
    if (drawn.size) publish();
  }).catch(() => {});

  /* And the scale followed when it changes: the zoom arriving after load, or
     changed in Settings. */
  if (typeof view.matchMedia === 'function') {
    let query = null;
    const changed = () => {
      arm();
      if (drawn.size) publish();
      scan();
    };
    const arm = () => {
      try {
        query?.removeEventListener?.('change', changed);
        query = view.matchMedia(`(resolution: ${scaleOf()}dppx)`);
        query.addEventListener?.('change', changed);
      } catch (err) { /* the next scan still notices the scale */ }
    };
    arm();
  }

  return { scan, restored };
};

module.exports = { start, OVERLAY };
