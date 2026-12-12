'use strict';

/* Explicit keyframes let ResizeObserver start a compositor glide without the
 * synchronous offsetHeight read that a CSS transition needs between writes.
 * Each element has one owner, shared by arrivals and the reply bar. */
const create = ({ later = setTimeout, cancelLater = clearTimeout } = {}) => {
  const moving = new WeakMap();
  let generation = 0;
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
    };
    try {
      record.animation = element.animate([from, to], { duration, easing, fill: 'both' });
      /* The keyframes now own the offset. The underlying style is already the
         destination, so completion, cancellation and a hidden window all settle. */
      restore(element, record);
      record.animation.onfinish = finish;
      record.timer = later(finish, duration + 100);
    } catch (err) {
      finish();
    }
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
  };
  return { park, letGo, shift, stop };
};

/* Translating the inner list down can extend scrollHeight. When WhatsApp
 * follows that extra scroll range it cancels the rise of the bubble. Move
 * the viewport instead. The separate translate property leaves the opening
 * transform alone, and additive effects let a quick undo reverse in place. */
const glideBy = (element, distance, duration, easing) => {
  if (!distance || typeof element.animate !== 'function') return;
  try {
    element.animate([{ translate: `0 ${distance}px` }, { translate: '0 0' }],
      { duration, easing, composite: 'add' });
  } catch (err) { /* The page is already at its final layout. */ }
};

/* Move the viewport by the distance the last message travelled. Each row
 * above an earlier reaction also moved by the change in that row's height.
 * Walk upwards so messages below the reaction stay in place. */
const glideReaction = (scroller, rows, changes, travel, duration, easing) => {
  let room = 0;
  for (const delta of changes.values()) room += Math.abs(delta);
  if (!room || Math.abs(travel) > room + 2) return;
  glideBy(scroller, travel, duration, easing);
  if (changes.size === 1 && changes.has(rows[rows.length - 1])) return;
  let above = 0;
  for (let i = rows.length - 2; i >= 0; i--) {
    above += changes.get(rows[i]) || 0;
    glideBy(rows[i], above, duration, easing);
  }
};

module.exports = { create, glideBy, glideReaction };
