'use strict';

const assert = require('assert');
const style = require('../src/style.js');

const shipped = style.build({ fontSize: 16 });
/* The element this build actually scrolls. It was checked on the live page: the
   panel body is not the scroller, and this build spells the marker data-testid,
   so the rule as first written applied to nothing at all. */
assert.match(shipped, /#main \[data-testid="conversation-panel-messages"\]/);
assert.doesNotMatch(shipped, /conversation-panel-body/);
assert.match(shipped, /will-change:\s*scroll-position/);
assert.match(shipped, /transform:\s*translate3d\(0, 0, 0\)/);
assert.doesNotMatch(shipped, /::\-webkit-scrollbar/);
assert.doesNotMatch(shipped, /\*\s*\{\s*font-family/);

/* The Arabic clip and the bidi rules are not switchable and never were worth
   being: every build carries them. */
assert.match(shipped, /padding-bottom: 0\.2em !important/);
assert.match(shipped, /\[contenteditable="true"\][\s\S]*padding-bottom: 0\.35em !important/);

/* Which way a line of a message reads. The body is a block of its own so that a
   wrapping Arabic message aligns to the right and the timestamp is pushed off
   the last line; the lines inside it take their direction from their own first
   strong character. `isolate` on the body and `plaintext` on the lines, never
   the other way round -- plaintext on an inline box hides the only Arabic in it
   from the paragraph around it, and text-align: start then resolves to left. */
const body = shipped.slice(shipped.indexOf('span.selectable-text.copyable-text {'));
assert.match(body, /display: block !important/);
assert.match(body, /unicode-bidi: isolate !important/);
assert.doesNotMatch(body.slice(0, body.indexOf('}')), /plaintext/);
/* And it is the SPAN that is named, with no #main and no div.copyable-text in
   front of it. A picture's caption is the same body under three plain divs, and
   its viewer is mounted outside #main -- the scoped selector this replaced
   reached neither, so an Arabic caption wrapped flush left in both. */
assert.doesNotMatch(body.slice(0, body.indexOf('{')), /#main|div\.copyable-text/);
const lines = shipped.slice(shipped.indexOf('span.selectable-text.copyable-text > span'));
assert.match(lines, /unicode-bidi: plaintext !important/);
/* text-align: start, never `right` -- an English line inside an Arabic message
   belongs on the left, which is the whole point of doing this per line. */
assert.match(lines, /text-align: start !important/);

/* The LAST line of a message, which WhatsApp leaves inline -- so text-align
   says nothing about it and it takes the body's direction, which is the one
   worked out for the whole message. An Arabic opening put every following
   English line on the left correctly and the last one on the right. It is made
   a block like its siblings so the rule above reaches it too. */
const last = shipped.slice(shipped.indexOf('> span:last-child'));
assert.match(shipped, /span\.selectable-text\.copyable-text:not\(\.quoted-mention\) > span:last-child:not\(\.selectable-text\) \{/);
assert.match(last.slice(0, last.indexOf('}')), /display: block !important/);
/* Both guards, and each one is a measured regression if it goes. Without the
   first, a quoted voice note grows a storey -- its preview is inline on purpose
   and a block cannot share that line (24px -> 38px, measured). Without the
   second, a one-line message ending in a mention drops the mention onto a line
   of its own: a piece is a plain span, a mention wears selectable-text. */
assert.match(shipped, /:not\(\.quoted-mention\) > span:last-child/);
assert.match(shipped, /> span:last-child:not\(\.selectable-text\)/);
/* And it stays a `display` rule: the body keeps `isolate`, which is what places
   a one-line Arabic message. plaintext there hides the only Arabic in the box
   behind an isolate and the whole fix undoes itself -- measured, twice. */
assert.doesNotMatch(last.slice(0, last.indexOf('}')), /unicode-bidi/);

/* User origin: a normal declaration there loses to the page's own, and
   WhatsApp writes `text-align: end` on exactly the lines this has to correct. */
assert.doesNotMatch(shipped.slice(shipped.indexOf('span.selectable-text')),
                    /text-align: (start|end)(?! !important)/);

/* A community thread. Its panel is outside #main, so a rule scoped to that
   reaches none of it -- which is how thread replies came out flush left with
   the conversation behind them flush right. */
const thread = shipped.slice(shipped.indexOf('\n[data-testid="comment-row"] div:not') + 1);
assert.match(thread, /^\[data-testid="comment-row"\] div:not\(\[contenteditable\]\) > span\.selectable-text\.copyable-text/);
assert.match(thread, /display: block !important/);
assert.match(thread, /text-align: start !important/);
/* plaintext HERE and isolate above, and the two are not interchangeable: a
   reply is one span with white-space: pre-line and the newlines still in it, so
   the block IS the thing whose paragraphs need a direction each. Measured with
   isolate instead: an English line inside an Arabic reply went flush right. */
assert.match(thread.slice(0, thread.indexOf('}')), /unicode-bidi: plaintext !important/);
assert.doesNotMatch(thread.slice(0, thread.indexOf('}')), /isolate/);
/* A reply is a message body too, and the body's rule says isolate, as important
   as this one: the heavier of the two decides. Ids, then classes, attributes
   and pseudo-classes, then tags -- a :not() weighs what is in it. */
const weight = selector => {
  const plain = selector.replace(/:(?:not|is)\(\s*([^,)]*)[^)]*\)/g, ' $1');
  const count = pattern => (plain.match(pattern) || []).length;
  return [count(/#[\w-]+/g), count(/\.[\w-]+|\[[^\]]*\]|:(?!:)[\w-]+/g),
    count(/(^|[\s>+])[a-z][\w-]*/g)];
};
const selectorOf = rule => rule.slice(0, rule.indexOf('{')).trim();
const bubble = shipped.slice(shipped.indexOf('\ndiv:not([contenteditable]) > span.selectable-text.copyable-text {') + 1);
assert.match(bubble.slice(0, bubble.indexOf('}')), /unicode-bidi: isolate !important/);
const [heavy, light] = [weight(selectorOf(thread)), weight(selectorOf(bubble))];
assert.ok(heavy[0] > light[0] || (heavy[0] === light[0] && heavy[1] > light[1]),
          `a thread's reply (${heavy}) has to outweigh a bubble's body (${light})`);
/* One of nothing but Arabic digits is the numeric rule's, in a thread as well. */
assert.match(selectorOf(thread), /:not\(\[data-wa-arabic-numeric\]\)$/);
/* The number after the name there has no direction of its own to read by. */
assert.match(shipped, /\n\[data-testid="comment-row"\] span > div \+ span \{\n  direction: ltr !important;/);

/* The drawer's own entrance animates flex-basis, which lays the whole app out
   again on every frame of it. Here it is made instant; the motion it loses is
   put back on the compositor by slideTheDrawer() in src/page/inject.js.

   Never `animation: none`: the keyframes END at the width, so cancelling them
   leaves the drawer nought pixels wide and Message info stops opening. */
assert.match(shipped, /\[data-testid="drawer-right"\][\s\S]*animation-duration: 1ms !important/);
assert.doesNotMatch(shipped, /animation: none/);
/* And no motion of our own on THAT panel: a CSS animation on it plays once,
   because it is never unmounted. The slide is inject.js's, on animationstart. */
const drawer = shipped.slice(shipped.indexOf('[data-testid="drawer-right"]'));
assert.doesNotMatch(drawer.slice(0, drawer.indexOf('}')), /animation-name|@keyframes/);

/* The reply bar over the composer is the case turned round -- its panel IS
   unmounted every time, so keyframes on it fire on every mount, and that is
   the event inject.js puts the caret back on, and hangs the bar's own motion
   on. The rule carries no motion itself; it exists to be started. */
assert.match(shipped, /footer \[data-testid="popup_panel"\] \{\n  animation: whatsapp-desktop-panel 1ms !important;/);
assert.match(shipped, /@keyframes whatsapp-desktop-panel/);
/* And the two properties WhatsApp tweens inline, frame by frame, as the bar
   grows. max-height is a layout property: unpinned, the footer and the
   conversation above it are laid out again on every frame of a 190ms open.
   Pinned at user origin, each of those writes decides nothing and the bar
   takes its height in one layout. 200px is WhatsApp's own ceiling, so a tall
   quoted message is still clipped where WhatsApp clips it. */
assert.match(shipped, /  max-height: 200px !important;/);
assert.match(shipped, /  transform: none !important;/);
/* Not scoped to #main: a community thread draws its composer in a panel of its
   own, outside #main, and a reply written there wants its caret too. */
assert.doesNotMatch(shipped, /#main footer \[data-testid="popup_panel"\]/);

/* A list of names is a column drawn one way round, and every name in it starts
   where the column does: an Arabic name sits where an English name sits, and
   only the words inside it read right to left.

   The name is the span that carries a dir attribute -- measured on the live
   list, every one of them says dir="auto" and NOT dir="rtl", so a rule written
   for the latter matches nothing at all. That is what the rule this replaced
   did, and it is why the names went on hanging off the right margin. */
const list = shipped.slice(shipped.indexOf('#pane-side span[title][dir]'));
assert.match(list, /text-align: left !important/);
assert.doesNotMatch(list.slice(0, list.indexOf('}')), /text-align: right/);
assert.doesNotMatch(shipped, /#pane-side[^{]*dir="rtl"/);
/* And which way round the column is drawn is WhatsApp's answer, not a constant:
   an Arabic interface puts <html dir="rtl">, the list on the right of the
   window and the picture at the right of every row, and a hard `left` there is
   the whole column pinned to the far side from the pictures. So the second half
   of the rule aligns the names to the right when the pane resolves rtl. */
assert.match(shipped, /#pane-side:dir\(rtl\) span\[title\]\[dir\]/);
assert.match(list.slice(list.indexOf(':dir(rtl)')), /text-align: right !important;/);
/* On the PANE, never on the name. `:dir()` against the span itself is the
   original bug written a second way -- dir="auto" resolves per name, so the
   Arabic ones would go right and the English ones left, which is exactly the
   report both halves of this rule exist to answer. */
assert.doesNotMatch(shipped, /span\[title\]\[dir\]:dir\(/);
/* And neither rule says anything about direction. Alignment is where the text
   sits in its box; `direction` or `unicode-bidi` on a name would be this client
   deciding which way a name reads, which is WhatsApp's answer to give. */
assert.doesNotMatch(list.slice(0, list.indexOf('}')), /direction:|unicode-bidi:/);
const mirrored = list.slice(list.indexOf(':dir(rtl)'));
assert.doesNotMatch(mirrored.slice(0, mirrored.indexOf('}')), /direction:|unicode-bidi:/);

/* The chat list is only one of those columns. The same names are listed again
   in the forward picker, on the Status tab, under New chat and in the search
   results, and each of those is a panel `#pane-side` cannot see -- so the scope
   is the row, which names itself `cell-frame-*` in every one of them. */
assert.match(shipped, /\[data-testid\^="cell-frame-"\] span\[title\]\[dir\]/);
assert.match(shipped, /\[data-testid\^="cell-frame-"\]:dir\(rtl\) span\[title\]\[dir\]/);
/* A PREFIX, and not `cell-frame-title`. A community's name above a group's is
   `cell-frame-label` -- 5 of the 76 names in the live chat list -- so a rule
   aimed at the title alone would drop them out of the column it claims to be
   generalising. `cell-frame-secondary`, the line underneath, comes with it and
   is meant to: it is furniture in the same row. */
assert.doesNotMatch(shipped, /\[data-testid="cell-frame-title"\] span\[title\]/);
/* Both halves of the pane rule stay, or neither does. `#pane-side` carries an
   id, so the plain one (1,2,1) outranks the general `:dir(rtl)` rule (0,4,1);
   drop `#pane-side:dir(rtl)` alone and an Arabic interface pins the chat list
   back to the left, which is the bug the pane rules were written to fix. */
assert.strictEqual(/#pane-side span\[title\]\[dir\]/.test(shipped),
                   /#pane-side:dir\(rtl\) span\[title\]\[dir\]/.test(shipped));

/* And the bio travels with the name it sits under -- "يبقي مع ال bio كمان يعني
   نحركهم الاتنين". A contact's About wears selectable-text and copyable-text on
   a plain div, so BODY above claims it as a message body at (0,3,2) and beats
   the row rule's (0,3,1); the name moved and the bio stayed against the right
   margin. Naming the class lifts the row rule over it. */
assert.match(shipped, /\[data-testid\^="cell-frame-"\] span\[title\]\[dir\]\.selectable-text/);
assert.match(shipped, /\[data-testid\^="cell-frame-"\]:dir\(rtl\) span\[title\]\[dir\]\.selectable-text/);
/* Both directions, or the bio is pinned left in an Arabic interface -- the same
   trap as the pane pair, one rule further down. */
assert.strictEqual(
  (shipped.match(/\[data-testid\^="cell-frame-"\] span\[title\]\[dir\]\.selectable-text/g) || []).length,
  (shipped.match(/\[data-testid\^="cell-frame-"\]:dir\(rtl\) span\[title\]\[dir\]\.selectable-text/g) || []).length);
/* The lift is specificity, not a second declaration: the class is named on the
   SAME rule, so a bio and the name above it can never disagree. */
const rowRule = shipped.slice(shipped.indexOf('#pane-side span[title][dir]'));
assert.match(rowRule.slice(0, rowRule.indexOf('}')), /\.selectable-text[\s\S]*text-align: left/);

/* A name does not always carry a `title`, so the name is asked for by the box
   it sits in as well. The Communities tab draws a community's OWN name with no
   title attribute on the span -- measured, all 5 of them -- so the rule that
   asks for one matched none of them and the Arabic community sat 29px off in
   an English list while its own subgroups were flush. */
assert.match(shipped, /\[data-testid="cell-frame-title"\] span\[dir\]/);
assert.match(shipped, /\[data-testid="cell-frame-label"\] span\[dir\]/);
assert.match(shipped, /\[data-testid="cell-frame-title"\]:dir\(rtl\) span\[dir\]/);
assert.match(shipped, /\[data-testid="cell-frame-label"\]:dir\(rtl\) span\[dir\]/);
/* And the widening stops there. `cell-frame-secondary` is the line UNDER the
   name, and it is a message preview far more often than an About: 68 of the 71
   on the live page carry no title and not one of them is a name. So the PREFIX
   rule keeps its `[title]`, and dropping it would sweep every Arabic preview in
   the chat list into the column. */
assert.doesNotMatch(shipped, /\[data-testid\^="cell-frame-"\] span\[dir\][^\w]/);
assert.doesNotMatch(shipped, /\[data-testid="cell-frame-secondary"\] span\[dir\]/);

/* The lines a drawer draws with no row around them: a contact's About, your own
   name, the name of a group under its picture. BODY takes them for messages and
   sends each to the start of its own words -- an Arabic bio went right under a
   name at the left, 213px off in a 465px box -- and a fixed side, which is what
   answered that, took the name of a group and of a community out of the middle
   WhatsApp now gives them. So the side is their box's.

   The drawer draws a real MESSAGE too (Message info, starred messages), and
   that must keep BODY's treatment or an Arabic one goes flush left in the one
   place it is quoted back at the user. `.copyable-area` does not separate them
   -- all 4 of the drawer's furniture spans sit in one -- but `msg-container`
   does: 14 of 14 message bodies in the conversation are inside one and none of
   the drawer's name/About spans is. Rows are excluded with it, so a search
   MATCH stays governed by the row rule above. */
const drawerRule = shipped.slice(shipped.indexOf('\n:is([data-testid="drawer-left"], [data-testid="drawer-right"])') + 1);
const inDrawer = selectorOf(drawerRule).split(/,\n/);
assert.strictEqual(inDrawer.length, 4);
assert.match(drawerRule.slice(0, drawerRule.indexOf('}')), /\{\s*text-align: -webkit-match-parent !important;\s*$/);
assert.match(inDrawer[0], /\[data-testid="msg-container"\] \*/);
assert.match(inDrawer[0], /\[data-testid\^="cell-frame-"\] \*/);
assert.doesNotMatch(shipped, /drawer-right"\][^{}]*\{\s*text-align: (left|right)/);
/* A field is one line in a line of its own; a description is a text, and each
   of its lines keeps the side of its own words. */
assert.match(inDrawer[1], /\[data-testid\*="-read-only"\]:not\(\[data-testid\*="description"\]\) > span$/);
/* The card a group opens with is in the conversation and in no bubble. */
assert.match(inDrawer[2], /\[data-testid~="group-notification-context-card-description"\]$/);
assert.match(inDrawer[3], /\[data-testid~="group-notification-context-card-description"\] > span$/);
/* All of it is as important as the message rules it answers, so it has to be
   the heavier: over the body and its lines, and over a line of nothing but
   Arabic digits or a phone number, which are given a side as well. */
const outweighs = (one, other) => {
  const [a, b] = [weight(one), weight(other)];
  assert.ok(a[0] > b[0] || (a[0] === b[0] && (a[1] > b[1] || (a[1] === b[1] && a[2] >= b[2]))), `${one} (${a}) against ${other} (${b})`);
};
const BODY = 'div:not([contenteditable]) > span.selectable-text.copyable-text';
const NUMBER = 'html[dir="rtl"] :is(span, div).selectable-text.copyable-text[data-wa-phone-number]';
for (const rule of [BODY, BODY + '[data-wa-arabic-numeric]', NUMBER]) {
  assert.ok(shipped.includes(rule), rule);
  outweighs(inDrawer[0], rule);
}
for (const line of [BODY + ' > span', BODY + ' > span[data-wa-arabic-numeric]']) outweighs(inDrawer[1], line);
outweighs(inDrawer[2], BODY);
outweighs(inDrawer[3], BODY + ' > span');
/* Every one of these is an ALIGNMENT and says nothing about direction: which
   way a name or a bio reads is WhatsApp's answer to give, not this sheet's. */
const wide = shipped.slice(shipped.indexOf('[data-testid="cell-frame-title"] span[dir]'));
assert.doesNotMatch(wide.slice(0, wide.indexOf('}')), /direction:|unicode-bidi:/);

/* The icon of a contact, a photo or a place touches its words, on the side they
   begin at: the right of Arabic, the left of English. WhatsApp draws the two
   together in four places and parted them in each, by 222 to 395px in the line
   under a chat's name and by 625 in the banner of a pinned message. */
const iconRules = shipped.slice(shipped.indexOf('[data-testid="last-msg-status"]'),
  shipped.indexOf('#main div.copyable-text[data-pre-plain-text]'))
  .split('}').slice(0, -1).map(rule => rule.split('{'))
  .map(([selectors, body]) => ({ selectors: selectors.trim().split(',\n'), body: body.trim() }));
const told = selector => {
  const rules = iconRules.filter(rule => rule.selectors.includes(selector)).map(rule => rule.body);
  assert.ok(rules.length, `no rule for ${selector}`);
  return rules.join('\n');
};
const orderOf = selector => Number(/(?:^|\s)order: (-?\d+) !important;/.exec(told(selector))[1]);
const SYMBOL = '[data-testid="chat-msg-symbol"]';
const KINDS = [SYMBOL, '[data-testid="chat_list_last_msg_media_thumb"]'];
const KIND = `:is(${KINDS.join(', ')})`;
const STATUS = '[aria-hidden="true"]';
const REACTED = 'span:first-child:not([class], [dir])';
const ARABIC = '[dir]:dir(rtl)';
const LINE = '[data-testid="last-msg-status"]';
const inLine = part => `${LINE}:dir(ltr) > ${part}`;
/* From the left, in an English interface: the words, the icon of their kind,
   and outside it the icon of a reply to a status. The ticks and the sender keep
   the order they had, before all of them. */
for (const kind of KINDS) {
  const icon = inLine(`${kind}:has(~ ${ARABIC}:last-child)`);
  assert.strictEqual(orderOf(icon), 1);
  /* The 3px to the words are a margin at the icon's inline end, so an icon that
     goes over to the other side turns round as well. */
  assert.match(told(icon), /direction: rtl !important/);
}
assert.strictEqual(orderOf(inLine(`${STATUS}:not(${REACTED} ~ *):has(~ ${ARABIC}:last-child)`)), 2);
/* An Arabic caption is at the left, beside the ticks, and used to fill the rest
   of the line: the icon after it would have been at the far end. */
for (const words of [`:is(${KIND}, ${STATUS}) ~ [dir="rtl"]:last-child`, `${REACTED} ~ ${KIND} ~ ${ARABIC}:last-child`]) {
  assert.match(told(inLine(words)), /flex-grow: 0 !important;\s+width: auto !important/);
}
/* "You reacted to:" and then quote marks round the icon and the words. The first
   mark is bare text, which no rule can move from 0, so all that stands before it
   is under 0: the sentence, the words, their icon, the icon of a status. */
for (const kind of KINDS) {
  const before = [REACTED, `${REACTED} + span`, `${REACTED} ~ ${KIND} ~ ${ARABIC}:last-child`,
    `${REACTED} ~ ${kind}:has(~ ${ARABIC}:last-child)`,
    `${REACTED} ~ ${STATUS}:has(+ ${KIND} ~ ${ARABIC}:last-child)`].map(part => orderOf(inLine(part)));
  assert.strictEqual(before[0], before[1], 'the sentence and the space after it stay together');
  for (let i = 2; i < before.length; i += 1) assert.ok(before[i - 1] < before[i], `${before}`);
  assert.ok(before.at(-1) < 0, `${before}`);
}
/* The banner of a pinned message: the words, the icon, and a photo's small
   picture, which stays at the far end. The room for the menu goes from between
   the icon and the words to the side the menu is on. */
const PINNED = '[data-testid="conversation-subheader"]';
const pinned = [`${SYMBOL} + ${ARABIC}`, `${SYMBOL}:has(+ ${ARABIC})`, `${SYMBOL} + ${ARABIC} + div`]
  .map(part => `${PINNED}:dir(ltr) ${part}`);
assert.deepStrictEqual(pinned.map(orderOf), [1, 2, 3]);
assert.match(told(pinned[1]), /margin-right: auto !important/);
const room = `${PINNED}:dir(ltr) :not([data-testid]) > `;
assert.match(told(`${room}${SYMBOL}:has(+ ${ARABIC})`), /padding-right: 28px !important/);
assert.match(told(pinned[0]), /padding: 0 !important/);
outweighs(pinned[0], `${room}[dir="rtl"]`);
/* A quoted name reads from the right whole, icon and words. A caption's box has
   a dir of its own, which is right, and is not touched. */
for (const box of ['[data-testid="quoted-message"] [role="button"]', 'footer [data-testid="quoted-message"] div']) {
  assert.strictEqual(told(`${box}:not([dir]):has(> ${SYMBOL} + .quoted-mention[dir="auto"]:dir(rtl))`), 'direction: rtl !important;');
}
/* The names on the cards go where the picture is, at the interface's side. */
for (const name of ['[data-testid="vcard-msg"] .selectable-text[dir="auto"]',
  '[data-testid="msg-container"] [role="button"][title] > div + div > div[dir="auto"]',
  '[data-testid="document-thumb-details"] span[dir="auto"]']) {
  assert.strictEqual(told(name), 'text-align: -webkit-match-parent !important;');
}
for (const name of ['[data-testid="event-creation-msg"] button .selectable-text[dir="auto"]',
  '[data-testid="sharable_event_invite_icon"] + div > .selectable-text[dir="auto"]']) {
  assert.strictEqual(told(name), 'width: fit-content !important;');
}
for (const { selectors, body } of iconRules) {
  for (const selector of selectors) {
    /* An Arabic interface has every icon at the right already: nothing is moved
       there, only words that went to the far side of their line. */
    if (/(?:^|\s)order:/.test(body)) assert.match(selector, /^\[data-testid="[\w-]+"\]:dir\(ltr\) /);
    /* The page's own rules are answered, and this sheet is at user origin. */
    for (const line of body.split('\n')) assert.match(line, / !important;$/);
    if (!selector.includes(':has(')) continue;
    /* :has() is asked of an icon or a button by its own attribute, or inside the
       composer: never of a row, of any div, or behind an :is(), all of which are
       tried on every element of the page. */
    let plain = selector;
    while (/\([^()]*\)/.test(plain)) plain = plain.replace(/\([^()]*\)/g, '');
    const subject = plain.split(/[\s>~+]+/).at(-1);
    assert.ok(selector.startsWith('footer ') || /^\[(?:data-testid|aria-hidden|role)=/.test(subject), selector);
    assert.doesNotMatch(subject, /last-msg-status|conversation-subheader/);
  }
}

/* There is no size knob for the conversation's own text any more. It was
   `view.chat-font-size`, it was a percentage that belonged to neither script
   beside the two per-script sizes in the Fonts window, and it came out of the
   client on 2026-09-03. What must not come back is a sheet that quietly
   re-sizes messages. */
assert.doesNotMatch(shipped, /0\.888rem/);
assert.doesNotMatch(shipped, /font-size: calc/);
/* An option the sheet no longer knows is not an option: an old config file
   still carrying the key changes nothing. */
assert.strictEqual(style.build({ fontSize: 16, chatScale: 130 }), shipped);
assert.strictEqual(style.build({ fontSize: 16 }, { fontSize: 16, chatScale: 110 }), shipped);

/* Nothing reverts the Arabic rules any more, because nothing turns them off.
   A sheet that is in the page is in it for good -- see style.js -- so a `revert`
   left over from the switch would be the newest rule and would undo them. */
assert.doesNotMatch(shipped, /revert/);

/* The placeholder avatar in the group-invite dialog, which WhatsApp draws at
   212px inside a 104px box. `max-` and not `width` is the whole point: the rule
   has to shrink the one icon that does not fit and leave every icon that does
   exactly where it was, so a plain `width: 100%` here would be the bug. */
assert.match(shipped, /span\[data-icon\] > svg \{[^}]*max-width: 100%/);
assert.match(shipped, /span\[data-icon\] > svg \{[^}]*max-height: 100%/);
assert.doesNotMatch(shipped, /span\[data-icon\] > svg \{[^}]*[^-]width: 100%/);

/*
 * The panels behind the nav rail and in You: nothing in the sheet may hold
 * their opacity or transform, and nothing in it animates them.
 *
 * Both were here. An !important `opacity: 1; transform: none` on every managed
 * panel, and an 18px keyframe slide on the same chain -- and an animation
 * cannot beat an !important declaration, so the slide drew nothing while
 * Chromium, which will not composite an animation of an !important property,
 * ran it on the main thread: "AffectsImportantProperty" in a trace, 160ms per
 * tab change and per settings page. The reveal is navigation.js's now, on the
 * panel itself, on the compositor.
 */
assert.doesNotMatch(shipped, /whatsapp-desktop-settings/);
assert.doesNotMatch(shipped, /\[data-wa-navigation-panel\][^{]*\{[^}]*(?:opacity|transform)/);
assert.doesNotMatch(shipped, /\[data-testid="drawer-(?:left|middle)"\] > div > span > div \{[^}]*animation/);
/* What it still does: the retiring panel is hidden on the spot, so two
   sections never overlap, and the surface sits on the CONTAINER while a panel
   is up -- on the panel it would fade with it and show the chat list through. */
assert.match(shipped, /\[data-wa-navigation-panel="inactive"\],\n\[data-wa-navigation-panel="waiting"\],\n\[data-wa-navigation-panel="pending"\] \{\n  visibility: hidden !important;/);
const surfaced = /:has\(> :is\(\[data-wa-navigation-panel="active"\], \[data-wa-navigation-panel="pending"\]\)\)/.source;
assert.match(shipped, new RegExp(/\[data-testid="drawer-left"\] > div > span/.source + surfaced));
assert.match(shipped, new RegExp(/\[data-testid="drawer-middle"\] > div > span/.source + surfaced + /[^{]*\{\n  background-color:/.source));
/* A first visit's stand-in is kept out of sight, and between two sections it
   holds the surface: the chat list never shows through on the way. */
assert.doesNotMatch(shipped, /span:has\(> :is\([^)]*"waiting"/, 'a stand-in held over Chats leaves the chat list showing');
/* The media hub keeps its short rise. */
assert.match(shipped, /\[data-testid="media-hub-modal"\] \{\n    animation: whatsapp-desktop-media 160ms/);

/* The label beside the nav rail -- "You", "Chats" -- which WhatsApp mounts
   already opaque under a `transition: opacity` that therefore never runs. It is
   built on hover and taken out again on leave, so this too is plain CSS.

   `[role="tooltip"]` and not the class it is drawn with: that class is
   generated (.xpip370 today) and the role is in the HTML specification. */
assert.match(shipped, /\[role="tooltip"\] \{\n    animation: whatsapp-desktop-tooltip 120ms/);
/* And only for a desktop that has not asked for less motion, like the media
   hub's rise and every motion the page script makes. */
assert.match(shipped, /@media \(prefers-reduced-motion: no-preference\) \{\n  \[role="tooltip"\] \{/);
assert.match(shipped, /@keyframes whatsapp-desktop-tooltip \{\n  from \{ opacity: 0; transform: scale\(0\.94\)/);
assert.doesNotMatch(shipped, /\.xpip370/);
/* Scale, never a slide: the box is positioned by a popper that writes its own
   transform on the WRAPPER, and a slide here would have to know which side of
   the rail the label came out on. */
assert.doesNotMatch(shipped.slice(shipped.indexOf('whatsapp-desktop-tooltip')), /translateX/);

/* The rail stands still when the account changes. The empty hint anchor that
   WhatsApp mounts under Calls in some accounts only gives back the column's
   4px gap: it keeps its box and its place, so the hint pinned to it can still
   find it -- never `display: contents` or `position: absolute`. */
const anchorAt = shipped.indexOf('[data-testid="navbar-primary-section"] > div > [data-testid$="-nux-anchor"]:empty {');
assert.ok(anchorAt >= 0, 'the rail lost the rule for the hint anchor');
const anchorRule = shipped.slice(anchorAt, shipped.indexOf('}', anchorAt));
assert.match(anchorRule, /margin-block-start: -4px !important/);
assert.doesNotMatch(anchorRule, /display|position/);

/*
 * The chat list as cards, and the fact that it is a switch rather than a rule.
 *
 * WhatsApp already draws a 12px-rounded 484x72 box behind every row and already
 * leaves the 4px gap -- measured on the live list -- and paints that box from
 * --WDS-surface-default, which is the very token #pane-side behind it is
 * painted from. So the card is drawn every time and invisible every time, and
 * all this does is raise it by one surface.
 */
const cards = style.build({ fontSize: 16, chatCards: true });
assert.match(cards, /:root\[data-wa-cards\] #pane-side \[role="row"\] > \[role="gridcell"\] > div > div,\n:root\[data-wa-cards\] #pane-side \[role="row"\] > \[role="button"\] > \[aria-selected\] > div \{/);
/*
 * And it is hung off a mark as well as left out of the sheet, which is belt as
 * well as braces and is not redundant. Leaving it out keeps it off a page that
 * LOADED with the switch off; the mark is what takes it off a page where the
 * switch has just been MOVED -- a sheet inserted at user origin cannot be taken
 * out again (measured; see the foot of src/style.js), so without the mark the
 * cards stayed on until the next restart. That was reported, and it is the same
 * fault that left a palette on after Default.
 */
assert.ok(style.CARDS_MARK, 'the mark is exported, because the client has to write it');
assert.ok(cards.includes('[' + style.CARDS_MARK + ']'));
assert.match(cards, /background-color: var\(--WDS-surface-elevated-default\) !important/);
/* A token and not a colour, so the one switch is right on every palette and on
   WhatsApp's own two without anything being kept in step. */
const cardRule = cards.slice(cards.indexOf('#pane-side [role="row"] > [role="gridcell"]'));
assert.doesNotMatch(cardRule, /#[0-9a-f]{6}/i);
/* Nothing is moved: the rounding, the width and the gap are WhatsApp's. */
assert.doesNotMatch(cardRule.slice(0, cardRule.indexOf('}')), /margin|border-radius|height|padding/);

/*
 * And the card still says which chat is open and which one the pointer is on.
 * WhatsApp shows both by changing that box's background-color, which the
 * `!important` above overrides -- so with the cards on, the open chat looked
 * like every other one. Reported against 1.10.10. The state is laid over the
 * card as a background-image, so the card's own colour stays put.
 */
const cardsPart = cards.slice(cards.indexOf(':root[data-wa-cards]'));
/* Target the row's direct gridcell so the nested name cannot pick up a highlight. */
assert.match(cardsPart, /#pane-side \[role="row"\]:hover > \[role="gridcell"\] > div > div,\n:root\[data-wa-cards\] #pane-side \[role="row"\]:hover > \[role="button"\] > \[aria-selected\] > div \{\n  background-image: linear-gradient\(var\(--WDS-surface-highlight\), var\(--WDS-surface-highlight\)\) !important;/);
/* A selected row only gets the active style while the conversation exists.
   WhatsApp can keep aria-selected on the row after Escape removes #main. */
assert.match(cardsPart, /:root\[data-wa-cards\]:has\(#main\) #pane-side \[role="row"\]:is\(\[aria-selected="true"\], :has\(\[aria-selected="true"\]\)\) > \[role="gridcell"\] > div > div,\n:root\[data-wa-cards\]:has\(#main\) #pane-side \[role="row"\]:is\(\[aria-selected="true"\], :has\(\[aria-selected="true"\]\)\) > \[role="button"\] > \[aria-selected\] > div \{/);
/*
 * And the cards stay while chats are picked. "Add to list" on a business
 * account, like "Select chats", turns the row's cell into a button with a
 * checkbox column beside the card: row > button > [aria-selected] > card,
 * measured 2026-12-13. With the rule stopping at the gridcell, every card went
 * black until the picking ended. Every one of the three rules reaches that card
 * too, and only that card: the checkbox column is also a div two levels under
 * the button, and a bare `> div > div` there would draw a card behind the box.
 */
for (const state of ['', ':hover', ':is([aria-selected="true"], :has([aria-selected="true"]))']) {
  assert.ok(cardsPart.includes(`#pane-side [role="row"]${state} > [role="button"] > [aria-selected] > div`), state || 'the card');
}
assert.doesNotMatch(cardsPart, /\[role="button"\] > div > div/);
assert.strictEqual(cardsPart.split('[role="button"]').length - 1, 3);
assert.match(cardsPart, /background-image: linear-gradient\(var\(--WDS-components-active-list-row\), var\(--WDS-components-active-list-row\)\) !important;/);
/* And nothing more than that: the open card looks as the open row does with
   the cards off. The accent ring that was here read as a green rectangle
   around the chat, and the owner asked for it gone. */
assert.doesNotMatch(cardsPart, /box-shadow|--WDS-accent/);
/* The open chat comes after the hover, so hovering the open chat keeps the
   open chat's look rather than dropping to the hover's. */
assert.ok(cardsPart.indexOf(':hover') < cardsPart.indexOf('[aria-selected="true"]'));
/* Never background-color for a state: that is the declaration the card owns. */
assert.doesNotMatch(cardsPart.slice(cardsPart.indexOf(':hover')), /background-color/);
assert.doesNotMatch(cardsPart, /#[0-9a-f]{6}/i);
assert.doesNotMatch(shipped, /aria-selected/);

/* And off is OUT of the sheet, not overridden in it. The rightmost compound is
   a bare `div`, so Chromium starts this at every div on the page and rules it
   out on the next step -- cheap, but paid on the one list in this client that
   redraws constantly, and not worth paying for a feature that is switched off.
   The privacy sheet is the same lesson learnt the expensive way. */
assert.doesNotMatch(shipped, /#pane-side \[role="row"\]/);
assert.doesNotMatch(shipped, /data-wa-cards/);
assert.strictEqual(style.build({ fontSize: 16, chatCards: false }), shipped);
assert.strictEqual(cards.length > shipped.length, true);

/* A chat on its way out (src/page/navigation.js) has no id, so that nothing
   takes it for the open one, and carries CLOSING_MAIN instead: every rule the
   client writes against #main reaches it the same, so it does not change
   colour, blur or shape in the frame it starts to fade. */
{
  const at = `:is(#main, [${style.CLOSING_MAIN}])`;
  assert.strictEqual(style.CLOSING_MAIN, 'data-wa-closing-main');
  assert.strictEqual(style.alsoClosing(':root[data-wa-theme="oled"] #main { --x: 1 }'),
    `:root[data-wa-theme="oled"] ${at} { --x: 1 }`);
  assert.strictEqual(style.alsoClosing('body.wa-privacy-active #main img,\n#main video {}'),
    `body.wa-privacy-active ${at} img,\n${at} video {}`);
  /* Another id that begins the same way is another element. */
  assert.strictEqual(style.alsoClosing('#main-menu, #mainx {}'), '#main-menu, #mainx {}');
  /* A :has() asks whether a chat is open, and one on its way out is not. */
  assert.strictEqual(style.alsoClosing(':root[c]:has(#main) .row, :has( #main) {}'), ':root[c]:has(#main) .row, :has( #main) {}');
  assert.strictEqual(style.alsoClosing(''), '');
  assert.strictEqual(style.alsoClosing(null), '');
  /* The whole shipped sheet comes through, every #main in it either. */
  const both = style.alsoClosing(cards);
  assert.doesNotMatch(both.replace(/:is\(#main, \[data-wa-closing-main\]\)/g, '').replace(/:has\(\s*#main/g, ''), /#main(?![\w-])/);
}

console.log('style checks pass');
