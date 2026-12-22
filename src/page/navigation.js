'use strict';

const registry = require('./registry.js');
const covered = require('./covered.js');

/* The rail and the conversation have separate lifetimes. Closing a chat must
 * also clear the rail's restore target; hiding it behind another tab must not.
 * Read the selected rail button rather than inferring a tab from #main. */
const start = ({ press, log, prepareChat = () => {}, window: view = window }) => {
  const doc = view.document;
  const RAIL = '[data-testid="chatlist-header"]';
  /* The box the rail, the list and the pane stand in, marked for SCREEN_CLIP
     in src/style.js. */
  const SCREEN = 'data-wa-screen';
  const LEFT = '[data-testid="drawer-left"] > div > span > div';
  const PANELS = LEFT + ', [data-testid="drawer-middle"] > div > span > div';
  /* Placeholders beside a tab stay steady: a full-size welcome surface is
     raster work and no information. */
  const PLACEHOLDER = '[data-testid="empty-state-drawer"], [data-testid="intro-panel"]';
  /* WhatsApp's stand-in for a section whose code is still on its way: a
     header and a spinner, drawn the first time a section is opened. */
  const LOADING = '[data-testid="loading-spinner"]';
  /* How long that stand-in is kept out of sight. A first visit whose code is
     already in the page swaps it for the section 40-80ms later, measured, and
     a spinner on screen for that long is a flash, not news; one still there
     after this is a section genuinely loading, and is shown. */
  const LOADING_GRACE_MS = 300;
  /* And how long an empty wrapper may hold the surface: WhatsApp's own
     Loadable turns one into its loading drawer after 200ms. */
  const HOLD_MS = 700;
  /* Every state this file hides a panel in. */
  const OUT_OF_SIGHT = ['inactive', 'waiting', 'pending']
    .map(state => `[data-wa-navigation-panel="${state}"]`).join(', ');
  const BODY = '[data-testid="conversation-panel-body"]';
  const MESSAGES = '[data-testid="conversation-panel-messages"], [data-tab="conversation-panel-messages"]';
  const EASE = 'cubic-bezier(0.22, 1, 0.36, 1)';
  const CHAT_ICON = /^(?:wds-ic-chat|chat)(?:-filled)?$/;
  let previous = null;
  let leavingChats = false;
  let departure = 0;
  let chatCollection = null;
  let chatMotions = [];
  let pendingChat = null;
  let requestedSection = null;
  /* The rail button that was selected when the owner asked for another one:
     which page the eye is on while the next one is being built. */
  let leftSection = null;
  let headingTo = null;
  let sectionAskedAt = -Infinity;
  let listMotion = null;
  let pendingList = false;
  /* The chat list's filters -- All, Unread, Favourites, Groups and the
     owner's own lists -- swap the list in one frame: measured 2026-12-12,
     nothing animates at all between one filter and the next. The list now
     rises in as it does coming back from a section, a little shorter, on the
     commit that changes its rows -- not on the click, which would fade out
     the list being left before the next one is there.

     Which filter is up is read off the row: the pill it presses. It used to
     be the click, matched against the wrapper WhatsApp draws its built-in
     chips in -- and only those have it. A list of the owner's with a colour,
     Follow up, is a bare button beside them, and the lists past the end of
     the row are items of the More lists menu, in a layer of its own; neither
     was a click on a filter, and their lists came up with no motion at all.
     Measured on the live client 2026-12-13: Unread, Follow up, and New order
     picked from the menu each press their pill in the very commit that
     changes the rows. So however a list is asked for -- a chip, a list, the
     menu, the keyboard -- that commit is the one it rises on. */
  const FILTERS = '[data-testid="chat_list_filters_row"]';
  const FILTER_MS = 600;
  let filterAsked = -Infinity;
  let filterLanded = false;
  /* The row as last read, and the pill it pressed. */
  let filterRow = null;
  let filterShown = '';
  let updateQueued = false;
  /* The accounts: see arrive and leave below. */
  let poses = [];
  let behind = false;
  let accountTurn = 0;
  let openingNext = false;
  let paneHeld = null;
  let opened = false;
  let rehearsal = null;
  let rehearseTimer = 0;
  let rehearseTries = 0;
  let owning = false;
  /* When the owner last pressed something: a page that changes within this
     of a click or a key is one they asked for. Account opens about 65ms after
     its click; WhatsApp's own loading-to-list swaps come later than this or
     during the reveal that is already running. */
  const ASKED_MS = 600;
  let lastInput = -Infinity;
  const now = () => (view.performance && typeof view.performance.now === 'function'
    ? view.performance.now() : Date.now());
  const stillness = typeof view.matchMedia === 'function'
    ? view.matchMedia('(prefers-reduced-motion: reduce)') : null;
  const panels = new Map();
  const preparing = new Set();
  const grab = name => registry.grab(view, name);
  const rail = () => {
    const root = doc.querySelector(RAIL);
    if (!root) return null;
    const buttons = [...root.querySelectorAll('button[aria-pressed]')];
    const chats = buttons.find(button => [...button.querySelectorAll('svg title')]
      .some(title => CHAT_ICON.test(title.textContent.trim())));
    const selected = buttons.find(button => button.getAttribute('aria-pressed') === 'true');
    return chats && selected ? { chats, selected, root } : null;
  };
  const visible = element => {
    if (element.closest?.(OUT_OF_SIGHT)) return false;
    const rect = element.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0 && element.getClientRects().length > 0;
  };
  const layerIsUp = state => {
    const meList = doc.querySelector('[data-testid="me-tab-drawer"] [role="listbox"]');
    for (const el of doc.querySelectorAll(
      '[role="menu"], [role="listbox"], [role="application"], [role="dialog"], [data-testid="drawer-right"]'))
      if (el !== meList && visible(el)) return true;
    /* A nested settings page or community detail keeps its own Back button.
       One Escape goes to that page, leaving the selected rail tab in place. */
    const panel = doc.querySelector(LEFT);
    if (panel && !panel.closest?.(OUT_OF_SIGHT)) {
      for (const title of panel.querySelectorAll('header svg title'))
        if (/^(?:ic-arrow-back|wds-ic-arrow-back|back)$/.test(title.textContent.trim())) return true;
    }
    /* Photo/status viewers need Escape themselves. They cover the rail even
       when they carry none of the usual dialog roles. */
    const rect = state.chats.getBoundingClientRect();
    const top = doc.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
    return !!top && !state.chats.contains(top);
  };
  const forgetClosedChat = () => {
    const activity = grab('WAWebSideNavButtonsActivityModel');
    const restore = grab('WAWebOpenLastActiveChatAction');
    try {
      if (typeof activity?.setLastActiveChat === 'function') activity.setLastActiveChat(null);
      if (typeof restore?.cancelPendingLastActiveChatRestore === 'function')
        restore.cancelPendingLastActiveChatRestore();
    } catch (err) { log('could not clear the closed chat restore target: ' + err.message); }
  };
  const activeId = () => {
    if (!chatCollection) chatCollection = grab('WAWebChatCollection')?.ChatCollection || null;
    try { return chatCollection?.getActive?.()?.id?.toString() || ''; }
    catch (err) { return ''; }
  };
  /*
   * The messages of a conversation that has just opened rise into place from
   * below, at once, whatever its history is doing.
   *
   * They used to wait for it. WhatsApp keeps one message per chat in memory
   * and reads the rest from its database as the chat opens, so for a chat not
   * opened yet this session the messages were held out of sight at their
   * first keyframe until the rows landed -- and that is the hang the owner
   * reported. Measured frame by frame on the live client 2026-12-12: the
   * header and composer up, the conversation under them empty for 250ms on a
   * switch and 460ms on a first open, then the messages, a little under a
   * second after the click. Held or not, the wait was WhatsApp's database and
   * its second render, and nothing here could shorten it by waiting.
   *
   * WhatsApp shortens it itself: a pointer resting on a row reads that chat's
   * history ahead of the click (measured: 1 message in memory, 51 a hundred
   * milliseconds after the pointer arrived), and a chat opened that way has
   * its history in the click's own render, so the rise runs on all of it. A
   * chat reached faster than that, or without the pointer -- the keyboard, a
   * banner, a link -- rises on what it has, and the rest fills in above the
   * last message when the database answers, which is how WhatsApp draws it.
   */
  /* The rise, eased over its whole length. It was 12px in 240ms on an
     ease-out so steep that half the travel was spent in the first two frames,
     and after the long task WhatsApp's own click handler runs (80-120ms,
     measured) those were the frames that went missing: the owner saw the
     messages jump up rather than rise. */
  const RISE_PX = 10;
  const RISE_MS = 300;
  const RISE_EASE = 'cubic-bezier(0.33, 1, 0.68, 1)';
  const reducedMotion = () => !!stillness?.matches;
  const motion = (element, frames, duration, easing = EASE) => {
    if (!element || reducedMotion() || typeof element.animate !== 'function') return null;
    try {
      owning = true;
      const animation = element.animate(frames, { duration, easing });
      owning = false;
      /* Raster the newly mounted content at its first keyframe before starting
         the clock. Otherwise the first native layout/paint can consume most
         of a short reveal, which makes it appear to jump to the end. */
      if (typeof animation.pause === 'function' && typeof view.requestAnimationFrame === 'function') {
        animation.pause();
        preparing.add(animation);
        view.requestAnimationFrame(() => {
          preparing.delete(animation);
          if (animation.playState !== 'paused') return;
          if (!element.isConnected || reducedMotion() || doc.visibilityState === 'hidden')
            animation.cancel();
          else animation.play();
        });
      }
      return animation;
    } catch (err) { owning = false; return null; /* A build without Web Animations still opens. */ }
  };
  const reveal = (element, offset, opacity, duration) => motion(element,
    [{ transform: `translate3d(0, ${offset}px, 0)`, opacity },
     { transform: 'none', opacity: 1 }], duration);
  /* WhatsApp slides the pages of a drawer itself: Account, Privacy, Chats,
     Notifications and Help come in from the side inside the You panel, and
     Back sends them out again -- two 300ms transforms on the page wrappers,
     measured on every one of them 2026-12-12. A reveal of the panel on top of
     that put the whole panel at opacity 0 in the frame the page changed, and a
     filmstrip of Account opening shows exactly that: the settings list, then
     a blank drawer, then the slide fading in. A page WhatsApp is already
     moving is left to WhatsApp. A finite motion only -- a spinner turning
     somewhere in the page, or a placeholder shimmering, is not a slide. */
  const slidingItself = panel => {
    try {
      return (panel.getAnimations?.({ subtree: true }) || []).some(animation => {
        const effect = animation.effect;
        if (!effect || effect.target === panel || animation.playState !== 'running') return false;
        const timing = effect.getTiming?.() || {};
        if (timing.iterations !== 1 || !(Number(timing.duration) <= 600)) return false;
        return (effect.getKeyframes?.() || []).some(frame => frame.transform && frame.transform !== 'none');
      });
    } catch (err) { return false; }
  };
  /* WhatsApp animates some panels itself -- a fade from 0.5 over 50ms on most,
     a slide in from the left over 300ms on Channels -- and the reveal below
     owns that same panel's opacity and transform. Two animations of one
     property on one element are the case the compositor will not take
     ("TargetHasIncompatibleAnimations" in a trace), so the reveal fell back to
     the main thread exactly when WhatsApp was busiest; and holding the native
     ones down with an !important style instead pinned THEM to the main thread,
     drawing nothing, 50-300ms per tab. The native motion of a panel goes
     through with no duration and no fill: it finishes on the spot, its promise
     still resolves, and it leaves no value behind.

     Only where the reveal is coming, though: in a section. The Chats tab's own
     drawers -- New chat, Archived, Starred messages, a new group -- are panels
     of the same drawer, and nothing in this file moves them; WhatsApp's slide
     is all the motion they have. Measured 2026-12-12 with every animate()
     call logged: New chat slides in by translateX(-100%) -> 0% and back out by
     the reverse, 300ms each way -- and quieted with the rest, it came up and
     went in a single frame. The section asked for decides, not the one still
     pressed: a click on Status from Chats mounts Status's panel before
     aria-pressed moves. */
  const chatsAhead = () => {
    const state = rail();
    return !!state && (requestedSection || state.selected) === state.chats;
  };
  const quietNativeMotion = () => {
    const proto = view.Element && view.Element.prototype;
    const native = proto && proto.animate;
    if (typeof native !== 'function' || native.__waQuiet) return;
    const MOVING = ['opacity', 'transform', 'translate', 'scale', 'rotate'];
    const panelMotion = frames => {
      const keys = Array.isArray(frames) ? frames.flatMap(frame => Object.keys(frame || {}))
        : Object.keys(frames || {});
      const moving = keys.filter(key => !['offset', 'easing', 'composite'].includes(key));
      return moving.length > 0 && moving.every(key => MOVING.includes(key));
    };
    const animate = function (frames, options) {
      try {
        if (!owning && panelMotion(frames) && this.matches?.(PANELS) && !chatsAhead())
          options = typeof options === 'object' && options
            ? { ...options, duration: 0, delay: 0, endDelay: 0, fill: 'none' }
            : { duration: 0, fill: 'none' };
      } catch (err) { /* not a panel: native arguments as given */ }
      return native.call(this, frames, options);
    };
    animate.__waQuiet = true;
    proto.animate = animate;
  };
  /*
   * Where a conversation opened, kept while the rise runs: its bottom, or the
   * messages in view.
   *
   * WhatsApp keeps a conversation that is at its bottom at its bottom as it
   * grows, and decides what "at its bottom" is from where the last message
   * stands. Any motion of the conversation moves that: measured on the live
   * client 2026-12-12, a chat that opened at its bottom grew 17px some 50ms
   * later, and with the messages still a few pixels into their rise WhatsApp
   * left the scroll where it was -- the last message cut off under the
   * composer for good. It did so with a rise of 6, 8, 10 and 12px alike, with
   * the list inside the scroller moved instead of the scroller, and with a
   * scale from the bottom edge; only a fade with no motion at all kept it at
   * the bottom.
   *
   * So while the messages are moving, a conversation that opened at its
   * bottom is kept there from here: a ResizeObserver answers after layout and
   * before paint, so the frame that would have shown it short shows it at the
   * bottom. It lets go when the rise is over, by which time WhatsApp can see
   * the bottom again.
   *
   * A conversation that opened anywhere else -- on its unread messages, or on
   * a message searched for -- is kept where it opened by Chromium, not by
   * WhatsApp: scroll anchoring scrolls it by whatever grows above the messages
   * in view, so they stay where they are. But Chromium does not anchor in a
   * scroller that has a transform on it. Measured 2026-12-13 on a scroller
   * made for it in the live page, with 17px put in above the rows in view: it
   * anchored with no motion, with an opacity animation and with will-change
   * alone, and it did not anchor with a running transform, a paused one, a
   * static one, or translate. So for as long as the messages rose, whatever
   * grew above them pushed them down. Probed frame by frame on a group opened
   * on 60 unread messages: WhatsApp put the divider 77px into the view, the
   * notice at the top of its history turned into "Click here to get older
   * messages", 17px taller, 184ms into the rise, and the divider and every
   * message under it dropped to 94px in one frame. With the rise off, the same
   * 17px came at the same moment, Chromium scrolled 1657 -> 1674 with it, and
   * nothing on screen moved.
   *
   * So while the messages rise, the first message in view is held where it
   * stands, the way Chromium would have held it: after layout and before
   * paint, by scrolling as far as it moved. It is measured against the
   * scroller's own box, which the rise moves together with the message, so
   * the rise is no move.
   *
   * Either way, a scroll by anything else -- the owner, or WhatsApp going to a
   * message -- is held from wherever it went: at the bottom if that is where,
   * and on the first message in view if not. WhatsApp can open a chat at its
   * bottom and go to its unread messages only after the rise has begun.
   */
  const HOLD_AFTER_MS = 150;
  const ROW = '[role="row"]';
  let viewHold = null;
  const fromBottom = scroller => scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight;
  /* The first message whose top is in view, how far down the view it stands,
     and the message it is: WhatsApp can draw a row again in a new element. */
  const placeOf = scroller => {
    const top = scroller.getBoundingClientRect().top;
    for (const row of scroller.querySelectorAll(ROW)) {
      const at = row.getBoundingClientRect().top - top;
      if (at >= 0) return { row, at, id: row.querySelector?.('[data-id]')?.getAttribute('data-id') || '' };
    }
    return null;
  };
  const rowAt = (scroller, place) => {
    if (place.row.isConnected) return place.row;
    if (!place.id) return null;
    const tag = scroller.querySelector(`[data-id="${place.id.replace(/["\\]/g, '\\$&')}"]`);
    return tag ? tag.closest?.(ROW) || null : null;
  };
  const releaseView = () => {
    const hold = viewHold;
    viewHold = null;
    if (!hold) return;
    try { hold.observer.disconnect(); hold.arrivals?.disconnect(); } catch (err) { /* already gone */ }
    hold.scroller.removeEventListener?.('scroll', hold.away);
    view.clearTimeout?.(hold.timer);
  };
  const holdView = (scroller, rise) => {
    releaseView();
    if (!rise || !scroller || typeof view.ResizeObserver !== 'function' ||
        typeof scroller.scrollHeight !== 'number') return;
    const hold = { scroller, observer: null, arrivals: null, away: null, timer: 0 };
    /* Where it is held: at its bottom, or on the first message in view, and
       the scroll it was last left at. */
    let bottom = false, place = null, top = 0;
    const mark = () => {
      top = scroller.scrollTop;
      bottom = fromBottom(scroller) <= 1;
      place = bottom ? null : placeOf(scroller);
    };
    try { mark(); } catch (err) { return; }
    const keep = () => {
      if (viewHold !== hold) return;
      if (bottom) {
        if (fromBottom(scroller) > 1) scroller.scrollTop = scroller.scrollHeight;
      } else {
        const row = place && Math.abs(scroller.scrollTop - top) <= 1 ? rowAt(scroller, place) : null;
        if (row) {
          const moved = row.getBoundingClientRect().top - scroller.getBoundingClientRect().top - place.at;
          if (Math.abs(moved) >= 0.5) scroller.scrollTop += moved;
        }
      }
      mark();
    };
    hold.away = () => {
      if (viewHold === hold && (bottom ? fromBottom(scroller) > 1 : Math.abs(scroller.scrollTop - top) > 1)) mark();
    };
    /* What it holds is watched as it comes, too. WhatsApp mounts the notice
       at the top of the history after the conversation's first commit -- the
       one that grew 17px -- and a box nobody was watching grew unseen. A box
       watched from now is reported on the next frame whatever its size, so
       one put in above the messages in view is answered as well. */
    const watched = new Set();
    const watch = () => {
      for (const child of scroller.children || []) {
        if (watched.has(child)) continue;
        watched.add(child);
        hold.observer.observe(child);
      }
    };
    try {
      hold.observer = new view.ResizeObserver(keep);
      hold.observer.observe(scroller);
      watch();
      if (typeof view.MutationObserver === 'function') {
        hold.arrivals = new view.MutationObserver(watch);
        hold.arrivals.observe(scroller, { childList: true });
      }
    } catch (err) { return; }
    scroller.addEventListener?.('scroll', hold.away, { passive: true });
    viewHold = hold;
    const done = () => {
      if (viewHold !== hold) return;
      view.clearTimeout?.(hold.timer);
      hold.timer = view.setTimeout(() => { if (viewHold === hold) releaseView(); }, HOLD_AFTER_MS);
    };
    rise.addEventListener?.('finish', done);
    rise.addEventListener?.('cancel', done);
    /* However the rise ends, or if its frames never come. */
    hold.timer = view.setTimeout(() => { if (viewHold === hold) releaseView(); }, RISE_MS + 1500);
  };
  const cancelChatMotion = () => {
    for (const animation of chatMotions) animation.cancel();
    chatMotions = [];
    releaseView();
  };
  const animateChat = (main, switching) => {
    cancelChatMotion();
    /* The messages rise from below on every open. They already have a
       compositor layer for scrolling (src/style.js), so this moves that layer
       and never the frame or the wallpaper behind it. */
    const scroller = main.querySelector(MESSAGES);
    const rise = motion(scroller || main.querySelector(BODY),
      [{ transform: `translate3d(0, ${RISE_PX}px, 0)`, opacity: 0 }, { transform: 'none', opacity: 1 }],
      RISE_MS, RISE_EASE);
    holdView(scroller, rise);
    if (!switching) {
      /* The header and composer slide in from the side the chat list is on,
         as the conversation takes the place of the empty panel. */
      const offset = doc.documentElement?.getAttribute('dir') === 'rtl' ? -14 : 14;
      chatMotions = [rise, ...[main.querySelector('header > div'), main.querySelector('footer > div')]
        .map(element => motion(element,
          [{ transform: `translate3d(${offset}px, 0, 0)` }, { transform: 'translate3d(0, 0, 0)' }],
          220, 'cubic-bezier(0.2, 0.8, 0.2, 1)'))].filter(Boolean);
      return;
    }
    /* A chat swap replaces #main in some builds and reuses it in others. Only
       the newly committed messages and identity move in either case. No
       delayed callbacks or copies of an old chat survive a rapid switch. */
    chatMotions = [rise, reveal(main.querySelector('header > div'), 2, 0.75, 140)].filter(Boolean);
  };
  /*
   * A conversation closing, drawn going rather than gone.
   *
   * Closing a chat had no motion at all: Escape, the menu's Close chat,
   * archiving or deleting it, leaving a group -- WhatsApp takes #main out of
   * the page in one commit and the panel behind it is simply there in the
   * next frame. Every one of those closes is the same removal, so it is
   * answered at the removal and not at any of the ways in.
   *
   * What goes is #main itself. React has let go of it for good, and its
   * pictures are still decoded, so it is put back up where it stood -- in the
   * box it was taken out of, so it is stacked as it was, under any menu or
   * dialog that is closing over it -- inert, answering to no pointer, and with
   * the marks the rest of this client finds a conversation by taken off: its
   * ids (#main above all), its test ids, its roles, and an editable composer.
   * The doodles keep theirs, which is what their bitmap is drawn by; the
   * scroller keeps its own, which nothing looks for outside #main. In place of
   * the id it carries a mark that the client's sheets read as #main (see
   * alsoClosing in src/style.js), so it keeps the palette and every rule of the
   * chat it was, and what the blur covered in it stays covered (covered.js).
   * Then it fades and sinks a little, the way the messages of a chat rise as it
   * opens, and is taken down.
   *
   * Where it stood and how far it was scrolled are read at the key or the
   * press that closes it, while it is still there to measure -- once it is out
   * of the page it has no box and its scroll is gone. A close with no key or
   * press behind it, a chat WhatsApp closes by itself, is left as it was; so
   * is one this client makes out of sight: the warm-up's, and an account's
   * going behind another.
   */
  const FAREWELL = 'data-wa-closing-chat';
  /* The same name as CLOSING_MAIN in src/style.js, which this page cannot
     require; tools/test-navigation.js holds the two together. */
  const FAREWELL_MAIN = 'data-wa-closing-main';
  const FAREWELL_MS = 200;
  const FAREWELL_PX = 8;
  const FAREWELL_EASE = 'cubic-bezier(0.4, 0, 0.2, 1)';
  const FAREWELL_KEEP = /^conversation-(?:background|panel-messages)/;
  let farewell = null;
  let noted = null;
  let quietUntil = -Infinity;
  const noteChat = () => {
    const main = doc.querySelector('#main');
    if (!main || typeof main.getBoundingClientRect !== 'function') return;
    try {
      const box = main.getBoundingClientRect();
      const scroller = main.querySelector(MESSAGES);
      const fromBottom = scroller && typeof scroller.scrollHeight === 'number'
        ? Math.max(0, scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight) : 0;
      /* And how it lays out its header, conversation and composer, while it
         still has the id: the copy drawn going has none, and a rule that
         reached the chat by #main would no longer reach it. The blur goes by
         more than the id: see covered.js. */
      const shape = view.getComputedStyle?.(main);
      noted = { main, fromBottom, box: { left: box.left, top: box.top, width: box.width, height: box.height },
        shape: shape ? { display: shape.display, flexDirection: shape.flexDirection } : null,
        cover: covered.coverOf(view, main) };
    } catch (err) { noted = null; }
  };
  const dropFarewell = () => {
    const run = farewell;
    farewell = null;
    if (!run) return;
    view.clearTimeout?.(run.timer);
    try { run.animation.cancel(); } catch (err) { /* already over */ }
    run.host.remove();
  };
  const seeOff = (main, parent) => {
    dropFarewell();
    const note = noted;
    noted = null;
    if (!note || note.main !== main || main.isConnected || behind || rehearsal || now() < quietUntil) return;
    if (reducedMotion() || doc.visibilityState === 'hidden') return;
    if (!parent || !parent.isConnected || typeof doc.createElement !== 'function' ||
        typeof main.animate !== 'function') return;
    const box = note.box;
    if (!(box.width > 0) || !(box.height > 0)) return;
    let host = null;
    try {
      const scroller = main.querySelector(MESSAGES);
      for (const el of [main, ...main.querySelectorAll('[id], [data-testid], [role], [contenteditable="true"]')]) {
        el.removeAttribute('id');
        el.removeAttribute('role');
        if (!FAREWELL_KEEP.test(el.getAttribute('data-testid') || '')) el.removeAttribute('data-testid');
        if (el.getAttribute('contenteditable') === 'true') el.setAttribute('contenteditable', 'false');
      }
      covered.wear(note.cover);
      /* What every rule written against #main reaches it by now (alsoClosing
         in src/style.js): the palette on it, the bubbles. */
      main.setAttribute(FAREWELL_MAIN, '');
      host = doc.createElement('div');
      host.setAttribute(FAREWELL, '');
      host.setAttribute('aria-hidden', 'true');
      host.setAttribute('inert', '');
      host.style.cssText = 'position: fixed; pointer-events: none; overflow: hidden; contain: strict; ' +
        'display: flex; flex-direction: column; margin: 0; padding: 0; ' +
        `left: ${box.left}px; top: ${box.top}px; width: ${box.width}px; height: ${box.height}px;`;
      main.style.flex = '1 1 auto';
      main.style.minHeight = '0';
      main.style.width = '100%';
      if (note.shape?.display) main.style.display = note.shape.display;
      if (note.shape?.flexDirection) main.style.flexDirection = note.shape.flexDirection;
      host.appendChild(main);
      parent.appendChild(host);
      /* Where the eye left it: a box that is fixed to something other than the
         window -- a transform somewhere above -- is moved back by the
         difference, and the conversation is scrolled where it was, its last
         message where it stood. */
      const at = host.getBoundingClientRect();
      if (Math.abs(at.left - box.left) > 0.5) host.style.left = `${2 * box.left - at.left}px`;
      if (Math.abs(at.top - box.top) > 0.5) host.style.top = `${2 * box.top - at.top}px`;
      if (scroller) scroller.scrollTop = Math.max(0, scroller.scrollHeight - scroller.clientHeight - note.fromBottom);
      const animation = host.animate(
        [{ opacity: 1, transform: 'none' },
         { opacity: 0, transform: `translate3d(0, ${FAREWELL_PX}px, 0)` }],
        { duration: FAREWELL_MS, easing: FAREWELL_EASE, fill: 'forwards' });
      const run = { host, animation, timer: 0 };
      farewell = run;
      animation.onfinish = () => { if (farewell === run) dropFarewell(); };
      /* However it ends, or if its frames never come. */
      run.timer = view.setTimeout(() => { if (farewell === run) dropFarewell(); }, FAREWELL_MS + 600);
    } catch (err) {
      if (host && !farewell) host.remove();
      log('closing chat: drawn gone at once: ' + err.message);
    }
  };
  const retire = (panel, record) => {
    panel.setAttribute('data-wa-navigation-panel', 'inactive');
    record.active = false;
    record.page = '';
    if (record.animation) { record.animation.cancel(); record.animation = null; }
    if (record.timer) { view.clearTimeout?.(record.timer); record.timer = null; }
  };
  const drawerOf = panel =>
    panel.closest?.('[data-testid="drawer-left"], [data-testid="drawer-middle"]') || panel.parentElement;
  const changeSection = (button, state) => {
    if (button === state.selected) return;
    requestedSection = button;
    leftSection = state.selected;
    pendingList = button === state.chats;
    if (listMotion) { listMotion.cancel(); listMotion = null; }
    /* New chat, Archived and the other drawers of the Chats tab are in the
       same place as a section's page and are not the page being asked for:
       they are written down as the Chats tab's, and left to WhatsApp. */
    if (state.selected === state.chats)
      for (const panel of doc.querySelectorAll(PANELS))
        if (!panels.has(panel))
          panels.set(panel, { owner: state.chats, group: drawerOf(panel), active: false, page: '', animation: null, timer: null });
    /* Back to Chats, the list is the destination and is already underneath:
       a section left standing would only cover it. Anywhere else, the page on
       screen stays until the next one has something to show -- see wait() --
       and only its motion stops. */
    for (const [panel, record] of panels) {
      if (button === state.chats) retire(panel, record);
      else if (record.animation) { record.animation.cancel(); record.animation = null; }
    }
  };
  /*
   * The front panel of a drawer with nothing to show yet: WhatsApp's empty
   * wrapper, or its loading drawer.
   *
   * Measured on first visits, frame by frame: Status, Calls and You mount the
   * loading drawer -- a header and a spinner -- for 40-80ms when their code is
   * in the page and for a whole round trip when it is not; Channels and
   * Communities mount a wrapper that draws NOTHING for up to 200ms (WhatsApp's
   * Loadable holds its spinner back that long). Either way WhatsApp has already
   * taken the old section down in the same commit, and the empty wrapper let
   * the chat list underneath show through: Status, then the chat list for
   * 60-130ms, then Channels -- the "it shows the chats for a moment" the owner
   * reported.
   *
   * So, until a page arrives: a page still standing in the same drawer stays
   * up and the newcomer is kept out of sight. With nothing standing, a move
   * between two sections gets the drawer's own surface -- the same blank the
   * reveal starts from -- and a move from Chats keeps the chat list, which is
   * what the eye was on. The loading drawer itself is shown only once it has
   * been up for LOADING_GRACE_MS: by then it is telling the owner something.
   */
  const wait = (panel, group, record, loading, destination, state) => {
    if (!record) {
      record = { owner: destination, group, active: false, page: '', animation: null, timer: null };
      panels.set(panel, record);
    }
    /* The wait is timed from when this panel began waiting, whatever it was
       before -- a sibling retired a moment ago, or a page that has since
       emptied. */
    if (!record.waiting) { record.waiting = true; record.since = now(); }
    /* Never for long: whatever is there by then is shown as it is. */
    const limit = loading ? LOADING_GRACE_MS : HOLD_MS;
    const waited = now() - record.since;
    if (waited >= limit) return true;
    let standing = false;
    for (const [old, other] of panels)
      if (old !== panel && other.active && other.group === group && old.isConnected) standing = true;
    const cover = !standing && !!leftSection && leftSection !== state.chats;
    /* An empty wrapper draws nothing, so it is only ever marked to put the
       surface over the chat list; a loading drawer is kept out of sight. */
    const mark = cover ? 'pending' : loading ? 'waiting' : '';
    const was = panel.getAttribute?.('data-wa-navigation-panel');
    if (mark && was !== mark) panel.setAttribute('data-wa-navigation-panel', mark);
    else if (!mark && was) panel.removeAttribute?.('data-wa-navigation-panel');
    if (!record.timer)
      record.timer = view.setTimeout(() => { record.timer = null; scheduleUpdate(); }, limit - waited);
    return false;
  };
  const animateSections = state => {
    /* Answered, or not going to be. Media and Send feedback open a window of
       their own and are never the selected button, and a page with something
       unsaved in it can be kept when WhatsApp asks before leaving it. Waited
       for like a section on its way, such a button took the section it was
       pressed from down for good: Status, then Media, and with the Media
       window closed again the list of updates was gone, and pressing Status
       did not bring it back. */
    if (requestedSection === state.selected ||
        (requestedSection === headingTo && now() - sectionAskedAt >= HOLD_MS)) requestedSection = null;
    const destination = requestedSection || state.selected;
    if (destination !== headingTo) {
      headingTo = destination;
      sectionAskedAt = now();
      /* And one look once the longest hold is over, so a section that never
         draws in these drawers cannot leave the old one standing. */
      view.setTimeout(scheduleUpdate, HOLD_MS + 50);
    }
    for (const [panel, record] of panels) {
      if (!panel.isConnected) {
        if (record.animation) record.animation.cancel();
        if (record.timer) view.clearTimeout?.(record.timer);
        panels.delete(panel);
      }
    }
    if (destination === state.chats) {
      for (const [panel, record] of panels) {
        if (record.owner === state.chats) panels.delete(panel);
        else if (panel.getAttribute?.('data-wa-navigation-panel') !== 'inactive' || record.active) retire(panel, record);
      }
      if (!requestedSection) leftSection = state.chats;
      return;
    }
    const fronts = new Set();
    let arrived = false;
    for (const panel of doc.querySelectorAll(PANELS)) {
      const group = drawerOf(panel);
      let record = panels.get(panel);
      if (record && record.owner !== destination) continue;
      /* The newest wrapper comes first, including nested You > Profile pages.
         Those keep the same selected rail button. Retire siblings by drawer,
         rather than only when the rail selection changes, before either can
         paint over the other. */
      if (fronts.has(group)) {
        if (!record) {
          panel.setAttribute('data-wa-navigation-panel', 'inactive');
          panels.set(panel, { owner: destination, group, active: false, page: '', animation: null, timer: null });
        }
        continue;
      }
      fronts.add(group);
      const page = panel.querySelector?.('[data-testid]');
      const loading = !!page && !!page.matches?.(LOADING);
      /* A wrapper with nothing in it yet takes nothing over. Profile's arrives
         about 50ms before its page, and retiring You on the wrapper put a blank
         surface on screen for those frames; the page it replaces stays up until
         this one has something to show. */
      if ((!record || !record.active) && (!page || loading)) {
        if (!wait(panel, group, record, loading, destination, state)) continue;
        record = panels.get(panel);
      }
      if (!record || !record.active) {
        if (record && record.timer) view.clearTimeout?.(record.timer);
        for (const [old, retiring] of panels)
          if (old !== panel && retiring.group === group && retiring.active) retire(old, retiring);
        panel.setAttribute('data-wa-navigation-panel', 'active');
        record = { owner: destination, group, active: true, page: '', animation: null, timer: null };
        panels.set(panel, record);
      }
      arrived = true;
      /* The panel is what moves, never something inside it. It is positioned
         and as big as the drawer, so a transform on it changes no layout and
         the compositor takes it whole. Its first child was the target before
         and that is not always a box: Profile mounts a wrapper 0px tall whose
         page hangs off it absolutely, so its reveal had no effect on the
         compositor and ran on the main thread for its whole 220ms -- measured
         -- which is the stutter Profile had and its siblings did not.

         One reveal per page the owner asked for. Profile is a panel of its
         own, but Account, Privacy and the rest replace the page inside the You
         panel, and so does Back -- the page root's test id says which page is
         up. WhatsApp swaps pages by itself too: Calls shows a loading page and
         then the list, under a different id. Restarting on that was a second
         fade over the first -- seen frame by frame. So a page that changes
         while a reveal is still running joins it, and one that changes long
         after the last click or key is WhatsApp's own business. */
      const key = page?.getAttribute?.('data-testid') || '';
      if (!key || key === record.page) continue;
      const first = !record.page;
      /* The section the loading drawer stood in for is what the owner asked
         for, however long it took to come: it gets the reveal. The drawer
         itself, still up after its grace, stands still -- a spinner fading in
         is two motions for one wait. */
      const afterLoading = record.loading;
      record.page = key;
      record.loading = loading;
      if (loading) {
        if (record.animation) { record.animation.cancel(); record.animation = null; }
        continue;
      }
      if (!first && !afterLoading) {
        const running = record.animation &&
          !['finished', 'idle'].includes(record.animation.playState);
        if (running || now() - lastInput > ASKED_MS || slidingItself(panel)) continue;
      }
      record.animation?.cancel();
      record.animation = page.matches?.(PLACEHOLDER) ? null : reveal(panel, 8, 0, 220);
    }
    /* The page that was up before the rail changed goes once the new one is
       on screen, wherever it stood -- and not a frame before. */
    if (arrived || now() - sectionAskedAt >= HOLD_MS) {
      for (const [panel, record] of panels)
        if (record.active && record.owner !== destination) retire(panel, record);
    }
    if (arrived) leftSection = destination;
  };
  const mediaCloseButton = () => {
    const media = doc.querySelector('[data-testid="media-hub-modal"]');
    if (!media || !visible(media)) return null;
    for (const el of doc.querySelectorAll('[role="menu"], [role="listbox"], [role="dialog"]'))
      if (!el.contains(media) && visible(el)) return null;
    if (media.querySelector('input[type="checkbox"], [role="checkbox"], input[type="search"], input[type="text"]')) return null;
    const rect = media.getBoundingClientRect();
    const top = doc.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
    if (top && !media.contains(top)) return null;
    const buttons = [...media.querySelectorAll('button, [role="button"]')]
      .filter(button => [...button.querySelectorAll('svg title')]
        .some(title => /^(?:ic-close|wds-ic-close|x)$/.test(title.textContent.trim())));
    return buttons.length === 1 ? buttons[0] : null;
  };
  const update = () => {
    const state = rail();
    if (!state) return;
    const main = doc.querySelector('#main');
    if (main && farewell) dropFarewell();
    const chats = state.selected === state.chats;
    const id = main ? activeId() : '';
    const messages = main?.querySelector(MESSAGES);
    const contentKey = messages?.querySelector?.('[data-id]')?.getAttribute('data-id') || '';
    animateSections(state);
    if (chats && !main && !leavingChats &&
        (!previous || (previous.chats && previous.main))) forgetClosedChat();
    if (chats && previous && !previous.chats && !requestedSection) pendingList = true;
    const list = chats && !requestedSection && pendingList &&
      (doc.querySelector('#side') || doc.querySelector('#pane-side'));
    if (list && list.firstElementChild) {
      if (listMotion) listMotion.cancel();
      listMotion = reveal(list, 8, 0, 220);
      pendingList = false;
    }
    if (filterLanded) {
      filterLanded = false;
      const rows = chats && !requestedSection && doc.querySelector('#pane-side');
      if (rows) {
        if (listMotion) listMotion.cancel();
        listMotion = reveal(rows, 6, 0, 200);
      }
    }
    if (main && (!previous?.main || (id && id !== previous?.id) ||
        (!id && main !== previous?.main))) {
      cancelChatMotion();
      pendingChat = { main, switching: !!(previous?.chats && previous.main),
        fromKey: previous?.contentKey || '' };
    } else if (pendingChat && main) pendingChat.main = main;
    else if (main && main !== previous?.main) prepareChat(main);
    /* The active model changes before React replaces the old conversation.
       Wait for its message identity to change, and don't replay when the same
       chat later replaces #main while filling its virtualised history. */
    if (pendingChat?.main === main && main?.querySelector(BODY) &&
        (!pendingChat.switching || !pendingChat.fromKey || contentKey !== pendingChat.fromKey)) {
      prepareChat(main);
      /* A banner's chat has come: its own entrance takes the pane over in this
         same frame. */
      if (paneHeld) releasePane(false);
      animateChat(main, pendingChat.switching);
      pendingChat = null;
    }
    if (main && main.querySelector(BODY)) {
      if (rehearsal) rehearsalDrawn();
      else opened = true;
    }
    if (behind) pose();
    if (!main) { cancelChatMotion(); pendingChat = null; }
    if (!chats) leavingChats = false;
    previous = { chats, main, id, contentKey };
  };
  const askFor = (button, state) => {
    changeSection(button, state);
    if (state.selected === state.chats && button !== state.chats) {
      /* The native click closes the chat before updating aria-pressed. Keep
         that intermediate DOM commit from looking like a manual Close chat. */
      leavingChats = true;
      const mine = ++departure;
      view.setTimeout(() => {
        if (mine === departure) { leavingChats = false; update(); }
      }, 1000);
    }
  };
  view.addEventListener('click', event => {
    const state = rail();
    const button = event.target?.closest?.('button[aria-pressed]');
    if (!state || !button || !state.root.contains(button)) return;
    askFor(button, state);
  }, true);
  view.addEventListener('pointerdown', () => { lastInput = now(); noteChat(); }, true);
  view.addEventListener('keydown', event => {
    lastInput = now();
    /* Escape, and the shortcuts that archive, delete or close a chat. */
    if (event.key === 'Escape' || event.ctrlKey || event.altKey || event.metaKey) noteChat();
    if (event.key !== 'Escape' || event.repeat || event.isComposing ||
        event.ctrlKey || event.altKey || event.metaKey || event.shiftKey) return;
    const mediaButton = mediaCloseButton();
    const state = rail();
    if (!mediaButton && (!state || state.selected === state.chats || layerIsUp(state))) return;
    /* The section's own capture handler can prevent Escape and do nothing on
       its first press. Handle this at document-start, ahead of that handler. */
    event.preventDefault();
    event.stopImmediatePropagation();
    const button = mediaButton || state.chats;
    if (!mediaButton) changeSection(button, state);
    let target = button;
    while (target.firstElementChild) target = target.firstElementChild;
    press(button, target);
  }, true);
  view.addEventListener('visibilitychange', () => {
    if (doc.visibilityState !== 'hidden') return;
    for (const animation of preparing) animation.cancel();
    preparing.clear();
    dropFarewell();
  });
  /* A box read before the window changed size is not where anything stands. */
  view.addEventListener('resize', () => { noted = null; });
  const scheduleUpdate = () => {
    if (updateQueued) return;
    if (typeof view.requestAnimationFrame !== 'function') { update(); return; }
    updateQueued = true;
    view.requestAnimationFrame(() => {
      updateQueued = false;
      update();
    });
  };
  const removalOf = (records, element) => {
    for (const record of records || [])
      for (const node of record.removedNodes || [])
        if (node === element || node.contains?.(element)) return record;
    return null;
  };
  /* The pill a filter row presses, by its id: all-filter, label_item_<n>.
     The hidden copies the row measures its pills by carry the same ids, and
     WhatsApp never presses one. */
  const pressedFilter = row => {
    const pill = row.querySelector('button[aria-pressed="true"]');
    return pill ? pill.id || pill.textContent : '';
  };
  /* Whether the row presses another pill than it did when last read. One met
     for the first time -- the page loading, the chat list coming back after
     a section that took it down -- is only read: nothing was switched, and
     the list has an entrance of its own. It stays mounted across sections
     otherwise (measured), so the lookup runs only while there is no row. */
  const filterMoved = records => {
    if (!filterRow?.isConnected) {
      filterRow = doc.querySelector(FILTERS);
      filterShown = filterRow ? pressedFilter(filterRow) : '';
      return false;
    }
    if (!records?.some(record => record.target && filterRow.contains?.(record.target))) return false;
    const shown = pressedFilter(filterRow);
    if (shown === filterShown) return false;
    filterShown = shown;
    return true;
  };
  const observer = new view.MutationObserver(records => {
    /* Closing is a navigation decision, not animation work. Clear its restore
       target in the removal microtask, before a fast tab change can restore
       the closed chat while the visual reconciliation waits for paint. */
    const removal = previous?.main && !leavingChats ? removalOf(records, previous.main) : null;
    if (removal && !doc.querySelector('#main')) {
      const gone = previous.main;
      const state = rail();
      if (previous.chats && state && state.selected === state.chats) {
        forgetClosedChat();
        cancelChatMotion();
        pendingChat = null;
        previous = { ...previous, main: null, id: '', contentKey: '' };
      }
      /* And drawn going, unless a section is being changed to: the section
         has its own entrance, and the pane its own placeholder. */
      if (!requestedSection) seeOff(gone, removal.target);
    }
    /* A filter asked for: its list has landed once the rows change -- in the
       commit that pressed its pill, as measured, or one soon after. */
    if (filterMoved(records)) filterAsked = now();
    if (now() - filterAsked <= FILTER_MS && records?.some(record => record.target?.closest?.('#pane-side'))) {
      filterAsked = -Infinity;
      filterLanded = true;
      scheduleUpdate();
      return;
    }
    /* Message text, ticks, and list previews cannot change the selected tab or
       mount a conversation. Avoid scanning every drawer for those updates.
       A pending conversation still needs its first content commit. */
    if (!pendingChat && !pendingList && records?.length && records.every(record =>
      record.target?.closest?.(MESSAGES + ', #pane-side')))
      return;
    /* React can commit the rail, drawers and conversation in separate batches.
       Reconcile once before paint, after those commits, rather than starting
       an animation in each microtask while the new page is still being built. */
    scheduleUpdate();
  });
  /*
   * On screen, and a frame into it.
   *
   * A page whose account is brought forward, or whose window comes back from
   * the tray, is told so after the fact (inject.js answers visibilityState
   * from what the app says), and whatever is to move on it waits for that: an
   * animation started while the page is out of sight is cancelled at its first
   * frame. A chat asked for from a banner waits `frames` more, so that the
   * page's first frames -- and an entrance that then runs on the compositor --
   * are under way before WhatsApp's render of the conversation holds the main
   * thread. Drop a stale click if the user has already switched away, even
   * if this page has come back by the time the callback runs.
   */
  const SHOWN_LIMIT_MS = 700;
  const whenShown = (fn, { frames = 0, limit = SHOWN_LIMIT_MS } = {}) => {
    let started = false;
    let ran = false;
    let timer = 0;
    const turn = accountTurn;
    const run = () => {
      if (ran) return;
      ran = true;
      if (turn === accountTurn && !behind && doc.visibilityState !== 'hidden') fn();
    };
    const go = () => {
      if (started) return;
      started = true;
      doc.removeEventListener?.('visibilitychange', check);
      view.clearTimeout?.(timer);
      if (!frames || typeof view.requestAnimationFrame !== 'function') { run(); return; }
      let left = frames;
      const frame = () => { if (--left > 0) view.requestAnimationFrame(frame); else run(); };
      view.requestAnimationFrame(frame);
      /* A page that draws no frames still gets its turn. */
      view.setTimeout(run, 50 * frames + 100);
    };
    const check = () => { if (doc.visibilityState !== 'hidden') go(); };
    doc.addEventListener?.('visibilitychange', check);
    timer = view.setTimeout(go, limit);
    check();
  };

  /*
   * An account coming forward draws itself in.
   *
   * Each account is a page of its own, and the app swaps which one is on
   * screen in a single frame: measured 2026-12-12, the rail's ring moved three
   * frames ahead and then the whole client was another client from one frame
   * to the next. The rail is the same in every page, so it stays where it is;
   * the chat list and the pane beside it rise into place, the way a section
   * does when it is asked for, so the change reads as one account coming
   * forward rather than a flash of another client.
   *
   * POSED while the page is behind, and only played once it is in front. The
   * page that comes forward is first shown as the last frame it drew, so an
   * entrance started when it hears it is on screen begins a frame or more
   * after that picture is up: the list at rest, then gone, then rising. So the
   * columns are put at the entrance's first frame as soon as the page goes
   * behind -- nobody is looking at it -- and kept there, on whatever WhatsApp
   * draws in them meanwhile, until the page is on screen again.
   *
   * A banner that brings an account forward to open a chat there (`opening`)
   * keeps the pane at that first frame until the conversation is drawn in it:
   * the conversation has its own entrance, and the pane under it showing the
   * empty panel for the moment WhatsApp takes to draw it would be a flash of
   * the wrong thing.
   */
  const ARRIVE_MS = 260;
  const ARRIVE_PX = 8;
  const PANE_WAIT_MS = 1200;
  const columns = () => {
    const header = doc.querySelector(RAIL);
    const box = header && header.parentElement;
    const side = doc.querySelector('#side');
    if (!box || !side) return [];
    const list = [...box.children].find(kid => kid !== header && kid.contains(side));
    if (!list) return [];
    /* Posed, the list and the pane stand 8px below the box they are in, and
       that box only clips: it can still be scrolled, and was -- see
       SCREEN_CLIP in src/style.js. Marked before the first pose is made. */
    if (box.getAttribute?.(SCREEN) === null) box.setAttribute(SCREEN, '');
    const out = [{ element: list, kind: 'list' }];
    /* A section open over the list -- Status, Calls, Settings -- is what shows
       there, and comes in with it. */
    const drawer = doc.querySelector(LEFT);
    if (drawer && !list.contains(drawer) && visible(drawer)) out.push({ element: drawer, kind: 'list' });
    const pane = list.nextElementSibling;
    if (pane && !pane.getAttribute('data-testid')) out.push({ element: pane, kind: 'pane' });
    return out;
  };
  const poseOf = element => {
    if (!element || reducedMotion() || typeof element.animate !== 'function') return null;
    try {
      owning = true;
      const animation = element.animate(
        [{ transform: `translate3d(0, ${ARRIVE_PX}px, 0)`, opacity: 0 }, { transform: 'none', opacity: 1 }],
        { duration: ARRIVE_MS, easing: EASE });
      owning = false;
      animation.pause();
      return animation;
    } catch (err) { owning = false; return null; }
  };
  const unpose = () => {
    for (const one of poses) one.animation.cancel();
    poses = [];
  };
  const pose = () => {
    const wanted = columns();
    if (poses.length === wanted.length && poses.every((one, n) =>
      one.element === wanted[n].element && one.animation.playState === 'paused')) return;
    unpose();
    for (const one of wanted) {
      const animation = poseOf(one.element);
      if (animation) poses.push({ ...one, animation });
    }
  };
  const releasePane = play => {
    const held = paneHeld;
    paneHeld = null;
    if (!held) return;
    view.clearTimeout?.(held.timer);
    if (play && held.animation.playState === 'paused') held.animation.play();
    else held.animation.cancel();
  };
  const comeForward = () => {
    if (doc.visibilityState === 'hidden' || !poses.length) return;
    behind = false;
    const turn = accountTurn;
    const held = poses;
    poses = [];
    const banner = openingNext;
    openingNext = false;
    let ran = false;
    const run = () => {
      if (ran) return;
      ran = true;
      for (const one of held) {
        if (turn !== accountTurn || reducedMotion() || !one.element.isConnected ||
            one.animation.playState !== 'paused') { one.animation.cancel(); continue; }
        if (one.kind === 'pane' && banner && !doc.querySelector('#main')) {
          releasePane(false);
          paneHeld = { animation: one.animation, timer: view.setTimeout(() => releasePane(true), PANE_WAIT_MS) };
          continue;
        }
        one.animation.play();
      }
    };
    /* One frame on screen at the pose first, so the clock does not start in
       the frame that has to draw the whole page. */
    if (typeof view.requestAnimationFrame === 'function') view.requestAnimationFrame(run);
    view.setTimeout(run, 100);
  };

  /* The first conversation pays for compiling the composer and shaping
     its fonts. Only warm it on an existing, read Message yourself thread.
     Even a quiet contact could receive a message during a background open.
     With no eligible self chat, warmup.js still preloads the components. */
  const REHEARSE_AFTER_MS = 1500;
  const REHEARSE_RETRY_MS = 3000;
  const REHEARSE_TRIES = 60;
  const REHEARSE_LIMIT_MS = 4000;
  const REHEARSE_SETTLE_MS = 250;
  const pickRehearsal = () => {
    const collection = grab('WAWebChatCollection')?.ChatCollection;
    const me = grab('WAWebUserPrefsMeUser');
    for (const get of ['getMaybeMeLidUser', 'getMaybeMePnUser']) {
      try {
        const id = me?.[get]?.();
        const chat = id && collection?.get?.(id);
        if (!chat?.id || chat.archive || chat.isLocked || chat.markedUnread ||
            chat.unreadCount !== 0 || !chat.msgs?.length) continue;
        return chat;
      } catch (err) { /* The other form of this account's ID may be available. */ }
    }
    return null;
  };
  /* A window gone to the tray waits longer than an account gone behind: an
     account behind another is posed out of sight (see pose), while a window
     brought back during the rehearsal would show it for the frame its close
     takes, and a window hidden for a few seconds is usually coming back. */
  const REHEARSE_HIDDEN_MS = 8000;
  const scheduleRehearsal = (ms = REHEARSE_AFTER_MS, retry = false) => {
    if (opened || rehearsal) return;
    if (!retry) rehearseTries = 0;
    view.clearTimeout?.(rehearseTimer);
    rehearseTimer = view.setTimeout(rehearse, ms);
  };
  const endRehearsal = why => {
    const run = rehearsal;
    if (!run) return;
    rehearsal = null;
    view.clearTimeout?.(run.timer);
    const cmd = grab('WAWebCmd')?.Cmd;
    try {
      if (activeId() === String(run.chat.id)) {
        quietUntil = now() + 1000;
        cmd?.closeActiveChat?.();
        forgetClosedChat();
      }
    } catch (err) { log('warm-up: could not close the rehearsed chat: ' + err.message); }
    if (run.drawn) opened = true;
    log('warm-up: ' + (why || 'drew a first conversation out of sight in ' + Math.round(now() - run.started) + 'ms'));
  };
  const stopRehearsal = () => {
    view.clearTimeout?.(rehearseTimer);
    rehearseTimer = 0;
    if (rehearsal) endRehearsal('stopped the first-conversation rehearsal: the page came on screen');
  };
  const rehearse = () => {
    rehearseTimer = 0;
    if (opened || rehearsal || doc.visibilityState !== 'hidden') return;
    const state = rail();
    const cmd = grab('WAWebCmd')?.Cmd;
    const drawer = doc.querySelector(LEFT);
    const ready = state && state.selected === state.chats && doc.querySelector('#pane-side') &&
      !doc.querySelector('#main') && !activeId() && !(drawer && visible(drawer)) &&
      cmd && cmd.isOfflineDeliveryEnd !== false &&
      typeof cmd.openChatBottom === 'function' && typeof cmd.closeActiveChat === 'function';
    if (!ready) {
      if (++rehearseTries < REHEARSE_TRIES) scheduleRehearsal(REHEARSE_RETRY_MS, true);
      return;
    }
    const chat = pickRehearsal();
    if (!chat) return;
    const run = { chat, started: now(), timer: 0, drawn: false, opened: false };
    rehearsal = run;
    run.timer = view.setTimeout(() => { if (rehearsal === run) endRehearsal('gave up on the first-conversation rehearsal: it was not drawn in time'); }, REHEARSE_LIMIT_MS);
    try {
      Promise.resolve(cmd.openChatBottom({ chat })).then(() => {
        if (rehearsal !== run) return;
        run.opened = true;
        rehearsalDrawn();
      }, () => { if (rehearsal === run) endRehearsal('the first-conversation rehearsal could not open its chat'); });
    } catch (err) { endRehearsal('the first-conversation rehearsal could not open its chat: ' + err.message); }
  };
  /* Opened and on the page: two frames for it to be drawn and its history to
     follow, then closed. */
  const rehearsalDrawn = () => {
    const run = rehearsal;
    if (!run || !run.opened || run.drawn) return;
    const main = doc.querySelector('#main');
    if (!main || !main.querySelector(BODY) || activeId() !== String(run.chat.id)) return;
    run.drawn = true;
    const close = () => view.setTimeout(() => { if (rehearsal === run) endRehearsal(); }, REHEARSE_SETTLE_MS);
    if (typeof view.requestAnimationFrame === 'function')
      view.requestAnimationFrame(() => view.requestAnimationFrame(close));
    else close();
  };

  /*
   * And the account that goes behind closes its chat.
   *
   * The page keeps running behind the one on screen -- it has to, for its
   * banners -- and so did whatever conversation was open in it: a chat the
   * owner had left, still open, with messages landing in it. The owner asked
   * for it closed, so that nothing arriving there is taken as read, and to
   * come back to the chat list. Closed through WhatsApp's own command, the one
   * its Close chat item calls; the place it would restore on the way back to
   * Chats is cleared with it.
   */
  const leave = () => {
    accountTurn++;
    behind = true;
    openingNext = false;
    releasePane(false);
    dropFarewell();
    if (rehearsal) endRehearsal('stopped the first-conversation rehearsal: the account went behind');
    if (doc.querySelector('#main') || activeId()) {
      const cmd = grab('WAWebCmd')?.Cmd;
      try {
        if (typeof cmd?.closeActiveChat !== 'function') throw new Error('WhatsApp\'s close command is not where it was');
        cmd.closeActiveChat();
        log('closed the chat of the account that went behind another');
      } catch (err) { log('could not close the chat of the account that went behind another: ' + err.message); }
    }
    forgetClosedChat();
    pose();
    scheduleRehearsal();
  };
  const arrive = ({ opening = false } = {}) => {
    behind = false;
    openingNext = !!opening;
    stopRehearsal();
    releasePane(false);
    comeForward();
  };
  doc.addEventListener?.('visibilitychange', () => {
    if (doc.visibilityState === 'hidden') {
      /* A window gone to the tray is out of sight as well. */
      if (!opened && !behind) scheduleRehearsal(REHEARSE_HIDDEN_MS);
      return;
    }
    stopRehearsal();
    comeForward();
  });

  /* The parser can replace the document-start html element. Watching the
     document also covers that replacement and the first conversation mount. */
  observer.observe(doc, {
    childList: true, subtree: true, attributes: true, attributeFilter: ['aria-pressed'],
  });
  quietNativeMotion();
  update();

  /* A section asked for without a click: a channel link moves the sidebar to
     Channels through WhatsApp's own calls (see showChannelsSection in
     inject.js), and that change gets the same hold a click on the rail gets,
     so the chat list is not swapped for an empty drawer while the Channels
     list loads. The button is found by its icon, because its label is
     translated. */
  const requestSection = icon => {
    const state = rail();
    if (!state) return false;
    const button = [...state.root.querySelectorAll('button[aria-pressed]')]
      .find(candidate => [...candidate.querySelectorAll('svg title')]
        .some(title => icon.test(title.textContent.trim())));
    if (!button) return false;
    askFor(button, state);
    return true;
  };
  return { requestSection, arrive, leave, whenShown };
};

module.exports = { start };
