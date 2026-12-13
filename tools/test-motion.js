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
const { glideBy } = require('../src/page/motion.js');
const moves = [];
const target = name => ({ name, animate(frames, options) {
  assert.equal(options.composite, undefined,
    'a glide replaces: Chromium runs an additive effect on the main thread');
  assert.equal(frames[1].translate, '0 0');
  const animation = { frames, options, progress: 0, cancelled: false,
    effect: { getComputedTiming: () => ({ progress: animation.cancelled ? null : animation.progress }) },
    cancel() { this.cancelled = true; } };
  moves.push([name, frames[0].translate]);
  this.last = animation;
  return animation;
} });
const viewport = target('viewport');
const rows = ['first', 'middle', 'last'].map(target);
const react = (index, delta, travel, seen) => {
  moves.length = 0;
  for (const one of [viewport, ...rows]) if (one.last) { one.last.cancel(); one.last.onfinish?.(); }
  glideReaction(viewport, rows, new Map([[rows[index], delta]]), travel, 240, 'ease-out', seen);
  return [...moves];
};
assert.deepEqual(react(2, 26, 26), [['viewport', '0 26px']], 'the bubble rises without adding any scroll range');
assert.deepEqual(react(2, -26, -26), [['viewport', '0 -26px']], 'removing the last reaction glides back down');
assert.deepEqual(react(1, 26, 0), [['middle', '0 26px'], ['first', '0 26px']],
  'a reaction above the last message leaves the following messages still');
assert.deepEqual(react(1, -26, 0), [['middle', '0 -26px'], ['first', '0 -26px']]);
assert.deepEqual(react(2, 26, 0), [], 'an unchanged position has nothing to animate');
assert.deepEqual(react(2, 26, 400), [], 'a scroll is not a reaction');
assert.deepEqual(react(1, 26, 0, row => row.name === 'first' ? 'above' : 'on'), [['middle', '0 26px']],
  'rows wholly above the screen are not moved, and the walk stops at the first');
assert.deepEqual(react(1, 26, 0, row => row.name === 'middle' ? 'below' : 'on'), [['first', '0 26px']],
  'a row below the screen is skipped and the walk goes on up');

/* A second glide on an element still moving starts where the first has got
   to, not from rest and not on top of it. */
const lone = target('lone');
moves.length = 0;
glideBy(lone, 40, 280, 'ease-out');
const first = lone.last;
first.progress = 0.75;
glideBy(lone, 30, 280, 'ease-out');
assert.ok(first.cancelled, 'the glide in flight is replaced, not stacked');
assert.deepEqual(moves, [['lone', '0 40px'], ['lone', '0 40px']],
  'it carries on from the 10px still to go, plus the new 30');
lone.last.cancel();
lone.last.onfinish?.();
moves.length = 0;
glideBy(lone, 12, 280, 'ease-out');
assert.deepEqual(moves, [['lone', '0 12px']], 'a finished glide leaves nothing to carry');
moves.length = 0;
const back = lone.last;
back.progress = 0;
glideBy(lone, -12, 280, 'ease-out');
assert.ok(back.cancelled, 'an undo before the first frame cancels the glide');
assert.deepEqual(moves, [], 'and nets out to standing still');
glideBy({}, 20, 280, 'ease-out');

/* What is left of a glide, read by the arrivals to take a row's own motion out
   of where it stands. */
const { glideAt } = require('../src/page/motion.js');
const read = target('read');
assert.equal(glideAt(read), 0, 'nothing of ours on it, nothing to take out');
glideBy(read, 50, 280, 'ease-out');
read.last.progress = 0.4;
assert.equal(glideAt(read), 30, 'a glide 40% of the way through has 60% of its distance left');
read.last.onfinish();
assert.equal(glideAt(read), 0, 'and none once it is over');

/* A glide that has to arrive with one already under way runs on that one's
   clock. Measured: a divider taken away 32ms after the message landed, with
   the list's rise a quarter done, and the rows over it bounced when they were
   given a fresh glide of their own. */
const { gliding } = require('../src/page/motion.js');
const leader = (progress, more = {}) => ({ playState: 'running', startTime: 1000, playbackRate: 1,
  effect: { getComputedTiming: () => ({ progress }), getTiming: () => ({ duration: 280, easing: 'cubic-bezier(0.33, 1, 0.68, 1)', delay: 0 }) },
  ...more });
const stray = target('stray');
moves.length = 0;
glideBy(stray, -54, 280, 'ease-out', leader(0.25));
assert.deepEqual(moves, [['stray', '0 -72px']],
  'drawn from where the leader\'s curve puts it: 54px still to go with three quarters of the curve left');
assert.equal(stray.last.startTime, 1000, 'started when the leader started');
assert.deepEqual(stray.last.options, { duration: 280, easing: 'cubic-bezier(0.33, 1, 0.68, 1)' },
  'and timed and eased as the leader is, whatever the caller asked for');
stray.last.progress = 0.25;
assert.equal(glideAt(stray), -54, 'so it stands this frame exactly where it was held');
stray.last.progress = 0.6;
assert.equal(glideAt(stray), -28.8, 'and closes the rest at the leader\'s pace');
assert.equal(gliding(stray), stray.last, 'its glide is there to be joined in turn');
for (const [why, lead] of [
  ['one not started yet starts with it anyway', leader(0, { startTime: null })],
  ['one finished is nothing to keep pace with', leader(1, { playState: 'finished' })],
  ['the last fifth of a curve is too little time to cover a distance in', leader(0.85)],
  ['one paused is not going anywhere', leader(0.3, { playState: 'paused' })],
  ['nor one running backwards', leader(0.3, { playbackRate: -1 })],
  ['nor one that will not say where it is', leader(null)],
  ['nor one that cannot be read at all', { playState: 'running', startTime: 1, playbackRate: 1, effect: {} }],
]) {
  const own = target('own');
  moves.length = 0;
  glideBy(own, 20, 280, 'ease-out', lead);
  assert.deepEqual(moves, [['own', '0 20px']], why);
  assert.deepEqual(own.last.options, { duration: 280, easing: 'ease-out' }, why + ': its own timing');
  assert.equal(own.last.startTime, undefined, why + ': and its own start');
}
stray.last.onfinish();
assert.equal(gliding(stray), null, 'and none once it is over');

/* A glide given more distance while it runs keeps its own clock: read before
   it is replaced, it is the one the replacement keeps pace with. */
const self = target('self');
moves.length = 0;
glideBy(self, 40, 280, 'ease-out');
const under = self.last;
Object.assign(under, { playState: 'running', startTime: 2000, playbackRate: 1, progress: 0.5 });
under.effect.getTiming = () => ({ duration: 280, easing: 'ease-out', delay: 0 });
glideBy(self, 10, 280, 'ease-out', gliding(self));
assert.ok(under.cancelled, 'the glide in flight is replaced');
assert.deepEqual(moves, [['self', '0 40px'], ['self', '0 60px']],
  '20px still to go plus 10 more, with half the curve left to cover them in');
assert.equal(self.last.startTime, 2000, 'on the clock it already had');

/* The same for a parked list on its way back: the change goes into the glide
   under way, and no new glide is started to wait a frame for. */
const keyed = [];
const lifted = { style: { transform: '', transition: '', opacity: '0.9' }, animate(frames, options) {
  const animation = { frames, options, playState: 'running', startTime: 500, playbackRate: 1, progress: 0.25,
    cancel() { this.cancelled = true; },
    effect: {
      getComputedTiming: () => ({ progress: animation.progress }),
      getTiming: () => ({ duration: options.duration, easing: options.easing, delay: 0 }),
      setKeyframes(next) { keyed.push(next); animation.frames = next; },
    } };
  animations.push(animation);
  return animation;
} };
motion.park(lifted, 185);
assert.equal(motion.retarget(lifted, 3), false, 'parked and not yet let go, there is no glide to take it on');
motion.letGo(lifted, 280, 'ease-out');
const home = motion.running(lifted);
assert.equal(motion.retarget(lifted, 3), true, 'a glide under way takes the change on');
assert.ok(!home.cancelled, 'without being started again');
assert.equal(motion.running(lifted), home, 'it is the same glide, for anything keeping pace with it');
assert.equal(home.frames[0].transform, 'translate3d(0, 189px, 0)',
  'drawn from as far out as 3px more needs, with three quarters of its curve left');
assert.equal(home.frames[1].transform, 'none', 'and still bound for where the page has it');
assert.equal(185 * 0.75 + 3, 189 * 0.75, 'so it stands 3px further out this frame and lands when it would have');
home.progress = 0.5;
assert.equal(motion.retarget(lifted, -2), true);
assert.equal(home.frames[0].transform, 'translate3d(0, 185px, 0)', 'changes add up, each at the curve\'s own point');
assert.equal(motion.retarget(lifted, 0), false, 'nothing to take on');
home.progress = 0.85;
keyed.length = 0;
assert.equal(motion.retarget(lifted, 5), false, 'the last fifth of a curve is too little time to cover a distance in');
home.progress = 0.3;
home.startTime = null;
assert.equal(motion.retarget(lifted, 5), false, 'nor is a glide that has not started anything to keep pace with');
home.startTime = 500;
home.effect.setKeyframes = () => { throw new Error('unsupported'); };
assert.equal(motion.retarget(lifted, 5), false, 'a page that will not change it starts one afresh');
assert.deepEqual(keyed, [], 'and none of these touched the glide');
motion.park(lifted, 40, true);
motion.letGo(lifted, 280, 'ease-out', true);
const faded = motion.running(lifted);
assert.equal(motion.retarget(lifted, 8), true);
assert.equal(faded.frames[0].opacity, '0', 'a glide that also fades keeps its fade');
assert.equal(faded.frames[1].opacity, '0.9');
motion.shift(lifted, 0, -67, 240, 'ease-out');
assert.equal(motion.retarget(lifted, 8), false, 'a shift is not a glide home: its end is not known yet');
motion.stop(lifted);
assert.equal(motion.retarget(lifted, 8), false, 'and a stopped element has nothing under way');

/* Whether the owner has an element away from where the page put it: the
   arrivals keep a parked list's scroll range out of WhatsApp's sight while it
   does, and only then. */
const parked = { style: { transform: '', transition: '', opacity: '' }, animate: carried.animate };
assert.equal(motion.active(parked), false, 'at rest it is not ours');
motion.park(parked, 40);
assert.equal(motion.active(parked), true, 'parked it is');
assert.equal(motion.running(parked), null, 'parked, nothing is moving it yet');
motion.letGo(parked, 200, 'ease-out');
assert.equal(motion.active(parked), true, 'and still while it is on its way back');
assert.equal(motion.running(parked), animations[animations.length - 1],
  'the glide taking it back, for a stray row to keep pace with');
animations[animations.length - 1].onfinish();
assert.equal(motion.active(parked), false, 'and not once it is home');
assert.equal(motion.running(parked), null);
motion.park(parked, 40);
motion.stop(parked);
assert.equal(motion.active(parked), false, 'nor once it is stopped');
assert.equal(motion.running(parked), null);

/* Told when an element is back: the arrivals keep the page's own scroll range
   a moment longer then, while the browser's still counts the glide. */
const rested = [];
const owner = create({
  later: cb => { timers.add(cb); return cb; },
  cancelLater: cb => timers.delete(cb),
  settled: element => { rested.push([element, owner.active(element)]); },
});
const homing = { style: { transform: '', transition: '', opacity: '' }, animate: carried.animate };
owner.park(homing, 40);
assert.deepEqual(rested, [], 'parked is not back');
owner.letGo(homing, 200, 'ease-out');
assert.deepEqual(rested, [], 'nor is on its way');
animations[animations.length - 1].onfinish();
assert.deepEqual(rested, [[homing, false]], 'home, and told so once it is no longer ours');
owner.park(homing, 40);
owner.stop(homing);
assert.deepEqual(rested, [[homing, false], [homing, false]], 'stopped is back as well');
owner.stop(homing);
assert.equal(rested.length, 2, 'stopping what is not moving tells nothing');
const loud = create({ settled: () => { throw new Error('owner trouble'); } });
loud.park(homing, 40);
assert.doesNotThrow(() => loud.stop(homing), 'the owner\'s trouble stays the owner\'s');
assert.equal(loud.active(homing), false);
console.log('motion checks pass');
