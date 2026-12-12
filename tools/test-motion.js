'use strict';

const assert = require('assert');
const { create, glideReaction } = require('../src/page/motion.js');
let timers = new Set();
const motion = create({
  later: cb => { timers.add(cb); return cb; },
  cancelLater: cb => timers.delete(cb),
});
const animations = [];
const element = {
  style: { transform: '', transition: 'opacity 100ms', opacity: '0.9' },
  get offsetHeight() { throw new Error('motion forced layout'); },
  animate(frames, options) {
    const animation = { frames, options, cancel() { this.cancelled = true; } };
    animations.push(animation);
    return animation;
  },
};
const original = { ...element.style };
motion.park(element, 55);
const arrivalClaim = element.__waMove;
motion.letGo(element, 220, 'ease-out');
assert.notEqual(element.__waMove, arrivalClaim, 'releasing takes ownership from a reply handover');
assert.equal(animations[0].frames[0].transform, 'translate3d(0, 55px, 0)');
assert.deepEqual(element.style, original, 'underlying styles settle immediately even if the window stops drawing');
const firstFinish = animations[0].onfinish;
motion.park(element, 28);
assert.ok(animations[0].cancelled, 'a new arrival cancels the previous glide');
motion.letGo(element, 140, 'ease-out');
firstFinish();
assert.ok(!animations[1].cancelled, 'an old completion cannot end a newer glide');
assert.equal(timers.size, 1, 'rapid arrivals retain only one cleanup timer');
animations[1].onfinish();
assert.ok(animations[1].cancelled, 'completion releases the compositor effect');
assert.equal(timers.size, 0);
assert.deepEqual(element.style, original);
motion.park(element, 67, true);
motion.letGo(element, 180, 'ease-out', true);
assert.equal(animations[2].frames[0].opacity, '0');
assert.equal(animations[2].frames[1].opacity, '0.9', 'reply content returns to its original opacity');
for (const callback of [...timers]) callback();
assert.deepEqual(element.style, original, 'the cleanup backstop restores a hidden window');
motion.park(element, 40, true);
motion.letGo(element, 180, 'ease-out', true);
const interrupted = animations[3];
motion.stop(element);
element.style.opacity = '0';
interrupted.onfinish();
assert.equal(element.style.opacity, '0', 'a dismissed reply entrance cannot overwrite its exit');
assert.ok(interrupted.cancelled);
assert.equal(timers.size, 0);
/* A list carried up with a reply bar that has not been given its room yet:
   moved from one offset to another and left standing at the second. */
const carried = {
  style: { transform: '', transition: '', opacity: '' },
  animate(frames, options) {
    const animation = { frames, options, cancel() { this.cancelled = true; } };
    animations.push(animation);
    return animation;
  },
};
motion.shift(carried, 0, -67, 240, 'ease-out');
const rise = animations[animations.length - 1];
assert.equal(rise.frames[0].transform, 'translate3d(0, 0px, 0)');
assert.equal(rise.frames[1].transform, 'translate3d(0, -67px, 0)');
assert.equal(carried.style.transform, 'translate3d(0, -67px, 0)',
  'a shift ends parked where it was sent, whether or not a frame comes');
motion.park(carried, 0);
assert.ok(rise.cancelled, 'the room arriving takes the shift over');
motion.stop(carried);
assert.deepEqual(carried.style, { transform: '', transition: '', opacity: '' },
  'netted out, the list is handed back exactly as it was');
const unsupported = { style: { transform: '', transition: '', opacity: '' } };
motion.park(unsupported, 55, true);
motion.letGo(unsupported, 220, 'ease-out', true);
assert.deepEqual(unsupported.style, { transform: '', transition: '', opacity: '' },
  'a missing Web Animations API leaves content visible at rest');
/* A short conversation follows the new bottom when its last row grows.
   Translating the list itself would extend the scroll range by another 26px,
   making WhatsApp scroll away the entire animation. */
const moves = [];
const target = name => ({ animate(frames, options) {
  assert.equal(options.composite, 'add', 'a quick removal composes with the rise already in flight');
  assert.equal(frames[1].translate, '0 0');
  moves.push([name, frames[0].translate]);
} });
const viewport = target('viewport');
const rows = ['first', 'middle', 'last'].map(target);
const react = (index, delta, travel) => {
  moves.length = 0;
  glideReaction(viewport, rows, new Map([[rows[index], delta]]), travel, 240, 'ease-out');
  return moves;
};
assert.deepEqual(react(2, 26, 26), [['viewport', '0 26px']], 'the bubble rises without adding any scroll range');
assert.deepEqual(react(2, -26, -26), [['viewport', '0 -26px']], 'removing the last reaction glides back down');
assert.deepEqual(react(1, 26, 0), [['middle', '0 26px'], ['first', '0 26px']],
  'a reaction above the last message leaves the following messages still');
assert.deepEqual(react(1, -26, 0), [['middle', '0 -26px'], ['first', '0 -26px']]);
assert.deepEqual(react(2, 26, 0), [], 'an unchanged position has nothing to animate');
assert.deepEqual(react(2, 26, 400), [], 'a scroll is not a reaction');
console.log('motion checks pass');
