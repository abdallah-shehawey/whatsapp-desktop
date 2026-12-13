'use strict';

/* Explicit keyframes let ResizeObserver start a compositor glide without the
 * synchronous offsetHeight read that a CSS transition needs between writes.
 * Each element has one owner, shared by arrivals and the reply bar. */
const create = ({ later = setTimeout, cancelLater = clearTimeout, settled = null } = {}) => {
  const moving = new WeakMap();
  let generation = 0;
  /* Told when an element is back where the page put it, its motion gone. */
  const atRest = element => {
    if (!settled) return;
    try { settled(element); } catch (err) { /* the owner's own business */ }
  };
  const restore = (element, record) => {
    for (const key of ['transform', 'transition', 'opacity'])
      element.style[key] = record.base[key];
  };
  const park = (element, at, dim) => {
    let record = moving.get(element);
    if (!record) {
      record = { base: {}, animation: null, timer: null };
      for (const key of ['transform', 'transition', 'opacity'])
        record.base[key] = element.style[key];
      moving.set(element, record);
    }
    cancelLater(record.timer);
    element.__waMove = ++generation;
    record.at = at;
    element.style.transition = 'none';
    element.style.transform = `translate3d(0, ${at}px, 0)`;
    if (dim) element.style.opacity = '0';
    if (record.animation) { record.animation.cancel(); record.animation = null; }
  };
  const letGo = (element, duration, easing, dim) => {
    const record = moving.get(element);
    if (!record) return;
    const mine = element.__waMove = ++generation;
    const from = { transform: element.style.transform };
    const to = { transform: record.base.transform || 'none' };
    if (dim) { from.opacity = element.style.opacity; to.opacity = record.base.opacity || '1'; }
    const finish = () => {
      if (element.__waMove !== mine || moving.get(element) !== record) return;
      cancelLater(record.timer);
      if (record.animation) record.animation.cancel();
      restore(element, record);
      moving.delete(element);
      atRest(element);
    };
    try {
      record.animation = element.animate([from, to], { duration, easing, fill: 'both' });
      record.glide = { animation: record.animation, frames: [from, to], at: record.at };
      /* The keyframes now own the offset. The underlying style is already the
         destination, so completion, cancellation and a hidden window all settle. */
      restore(element, record);
      record.animation.onfinish = finish;
      record.timer = later(finish, duration + 100);
    } catch (err) {
      finish();
    }
  };
  /*
   * What the glide under way has left to go, changed by `distance` on its own
   * clock: the same start, duration and easing, from as far out as what is
   * left of its curve needs for the new distance to close with it.
   *
   * For a change that comes while the element is on its way back: rows
   * dropping off the top of the conversation, a message growing into its
   * quote. Parked afresh and let go instead, the element stood still for the
   * frame its new glide took to start, and set off again at a new pace.
   * Measured on the live client: WhatsApp took two rows off the top 28ms into
   * a send, the list's glide was started again from where it stood, and it
   * stood there 16ms while every other motion on screen went on -- the rows
   * over a divider, on the first glide's clock, sank 8.6px under the
   * stopped list and rose again.
   *
   * False when there is no glide to take it on (none, not started, finished,
   * all but done -- see paceOf), and the caller parks and lets go afresh.
   */
  const retarget = (element, distance) => {
    const record = moving.get(element);
    const glide = record && record.glide;
    if (!glide || glide.animation !== record.animation || !distance) return false;
    const pace = paceOf(glide.animation);
    if (!pace) return false;
    const at = Math.round((glide.at + distance / pace.left) * 100) / 100;
    const frames = [{ ...glide.frames[0], transform: `translate3d(0, ${at}px, 0)` }, glide.frames[1]];
    try {
      glide.animation.effect.setKeyframes(frames);
    } catch (err) { return false; }
    glide.frames = frames;
    glide.at = record.at = at;
    return true;
  };
  /* From one offset to another, and left parked at the second: the first half
     of a motion whose end is not known yet. The underlying style is the
     destination, so the element is where it was sent whether or not a frame
     ever comes to show the way there. */
  const shift = (element, from, to, duration, easing) => {
    park(element, to);
    const record = moving.get(element);
    try {
      record.animation = element.animate(
        [{ transform: `translate3d(0, ${from}px, 0)` }, { transform: `translate3d(0, ${to}px, 0)` }],
        { duration, easing });
    } catch (err) { /* already standing at `to` */ }
  };
  const stop = element => {
    const record = moving.get(element);
    if (!record) return;
    element.__waMove = ++generation;
    cancelLater(record.timer);
    if (record.animation) record.animation.cancel();
    restore(element, record);
    moving.delete(element);
    atRest(element);
  };
  /* Whether this owner has the element parked or on its way back: the only
     time it can stand anywhere but where the page put it. */
  const active = element => moving.has(element);
  /* The motion taking it back, while there is one: what a glide that has to
     arrive with it keeps pace with (see glideBy). */
  const running = element => moving.get(element)?.animation || null;
  return { park, letGo, retarget, shift, stop, active, running };
};

/* Translating the inner list down can extend scrollHeight. When WhatsApp
 * follows that extra scroll range it cancels the rise of the bubble. Move
 * the viewport instead. The separate translate property leaves the opening
 * transform alone.
 *
 * Replacing, never additive. `composite: 'add'` was how a quick undo used to
 * reverse in place, and Chromium will not hand an additive effect to the
 * compositor: traced, every one of these glides came back
 * EFFECT_HAS_NON_REPLACE_COMPOSITE_MODE and ran on the main thread -- the
 * thread WhatsApp spends the frames after a send on, so a message in a short
 * chat rose in steps. A glide that lands on a moving element starts from
 * where the one before has got to instead, read off that effect's own eased
 * progress rather than off the page, so nothing is laid out to ask. */
const glides = new WeakMap();
const glideAt = element => {
  const glide = glides.get(element);
  if (!glide) return 0;
  try {
    const progress = glide.animation.effect.getComputedTiming().progress;
    return progress === null || progress === undefined ? 0 : glide.from * (1 - progress);
  } catch (err) { return 0; }
};
/*
 * A glide that starts while another is under way and has to arrive with it --
 * `along`, the motion it joins -- runs on that one's clock: the same start,
 * duration and easing, from as far out as the leader's own curve puts it, so
 * that what is left of the distance closes at the leader's pace and the two
 * land in the same frame.
 *
 * Started fresh instead, it ran out of step. Measured on the first message
 * sent after the client had sat minimised: WhatsApp took its "unread
 * messages" divider away 32ms after the message landed, when the list's own
 * rise was a quarter done. The rows over the divider were held where they
 * were and given their own 280ms glide down, which only began two frames
 * later -- so they rose 25px with the list and then sank 15px back, a bounce
 * the size of the divider, on the one send that has it. Joined, on the same
 * send, they went 10.7px up in one motion, no frame more than 2px. (The
 * divider itself now leaves with the message -- see dropDividers in
 * src/page/inject.js -- and this is for whatever else changes on its own a
 * few frames into a glide: a picture finishing, a message deleted.)
 *
 * Nothing to join when the leader has not started (one started in the same
 * frame starts with it anyway), has finished, or is all but done: the last
 * fifth of an eased curve is too little time to cover a distance in.
 */
const JOIN_LEFT_MIN = 0.2;
const paceOf = animation => {
  if (!animation) return null;
  try {
    if (animation.playState !== 'running' || animation.startTime === null ||
        animation.startTime === undefined || animation.playbackRate !== 1) return null;
    const progress = animation.effect.getComputedTiming().progress;
    if (progress === null || progress === undefined) return null;
    const left = 1 - progress;
    if (!(left >= JOIN_LEFT_MIN)) return null;
    const { duration, easing, delay } = animation.effect.getTiming();
    if (delay || !(duration > 0)) return null;
    return { start: animation.startTime, left, duration, easing };
  } catch (err) { return null; }
};
const glideBy = (element, distance, duration, easing, along = null) => {
  if (!distance || !element || typeof element.animate !== 'function') return;
  const from = Math.round((distance + glideAt(element)) * 100) / 100;
  /* Read before the glide this replaces is cancelled: that can be the very
     one to keep pace with, a change to the distance of a glide under way. */
  const pace = paceOf(along);
  const previous = glides.get(element);
  if (previous) {
    glides.delete(element);
    try { previous.animation.cancel(); } catch (err) { /* already gone */ }
  }
  if (Math.abs(from) < 0.5) return;
  /* Joined, it is drawn from where the leader's curve has it: `from` now, at
     the leader's progress, and nothing when the leader lands. */
  const first = pace ? Math.round(from / pace.left * 100) / 100 : from;
  try {
    const animation = element.animate([{ translate: `0 ${first}px` }, { translate: '0 0' }],
      pace ? { duration: pace.duration, easing: pace.easing } : { duration, easing });
    if (pace) animation.startTime = pace.start;
    const glide = { animation, from: first };
    glides.set(element, glide);
    animation.onfinish = () => { if (glides.get(element) === glide) glides.delete(element); };
  } catch (err) { /* The page is already at its final layout. */ }
};
/* The glide on an element, while there is one: for a glide elsewhere that has
   to arrive with it. */
const gliding = element => glides.get(element)?.animation || null;

/* Move the viewport by the distance the last message travelled. Each row
 * above an earlier reaction also moved by the change in that row's height.
 * Walk upwards so messages below the reaction stay in place.
 *
 * Only rows that can be seen are moved: `seen(row, offset)` says whether a
 * row is on screen at either end of its glide, and the first row wholly above
 * the screen ends the walk -- everything over it is further up still. A
 * reaction on a recent message used to start one animation for every row in
 * the conversation's window, forty and more, each a layer to raster in the
 * frame the reaction lands. */
const glideReaction = (scroller, rows, changes, travel, duration, easing, seen = null) => {
  let room = 0;
  for (const delta of changes.values()) room += Math.abs(delta);
  if (!room || Math.abs(travel) > room + 2) return;
  glideBy(scroller, travel, duration, easing);
  if (changes.size === 1 && changes.has(rows[rows.length - 1])) return;
  let above = 0;
  for (let i = rows.length - 2; i >= 0; i--) {
    above += changes.get(rows[i]) || 0;
    if (!above) continue;
    const where = seen ? seen(rows[i], above) : 'on';
    if (where === 'above') break;
    if (where === 'on') glideBy(rows[i], above, duration, easing);
  }
};

module.exports = { create, glideAt, glideBy, gliding, glideReaction };
