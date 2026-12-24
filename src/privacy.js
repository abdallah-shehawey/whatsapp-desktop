/*
 * Blurring the conversation, for the person standing behind you.
 *
 * The threat this answers is a shoulder over yours in a cafe or an office, and
 * nothing more: the messages are still in the page and still in memory, and
 * anyone with the machine can read them. What it buys is that a glance at the
 * screen -- while you are turned away, while you are sharing it, while the
 * window is in the background -- costs nothing.
 *
 * Two ways in, because the two moments are different. Ctrl+Alt+P is the one you
 * press when somebody walks up; `auto-blur` is the one that catches the time you
 * did not. Hover reveal is what makes it usable to leave on: the line under the
 * pointer is readable and the rest of the screen is not.
 *
 * It is drawn as a user stylesheet, so WhatsApp's own !important rules do not
 * win over it. The sheet is inserted only while something is actually covered
 * -- see styleSheet in src/main.js -- and the classes on <body> decide which
 * parts of it apply.
 *
 * What is covered is said once, in the lists below, and both rules -- the one
 * that covers a thing and the one that uncovers it under the pointer -- are
 * written from the same line. They used to be written out twice, by the class
 * names and test ids of one WhatsApp, and by the next one half of them named
 * nothing: a document's name and first page, a GIF, the names over the messages
 * of a group, and the whole of a contact's page stood readable on a covered
 * screen. So a message is covered as a bubble, whatever is in it, and a list by
 * what a name and a face are drawn with in every list there is.
 *
 * Nothing here uses :has(). It is the obvious way to reach the row around a
 * name, and it cost 22ms of the 27ms this sheet spent per style recalc on a
 * 300-row list: Chromium matches right to left, so `div:has(> span[title])`
 * is evaluated against every div on the page. The name inside those rows is
 * already blurred by its own selector, so the :has() rules were buying the
 * padding around text that was covered anyway.
 */
'use strict';

/* A message, wherever one is drawn: in the chat, among the starred ones, on the
   page about one message. */
const MESSAGE = '[data-testid="msg-container"]';

/* And a reply to an announcement, in the window that has all of them: a face,
   and beside it who, when and what. */
const REPLY = '[data-testid="comment-row"]';

/* A line of the conversation: a message, or the field the next one is written
   in, with the one it answers over it. */
const SPOKEN = `:is(${MESSAGE}, footer)`;

/* "Mega changed the group name to ...". */
const NOTICE = '#main [data-testid="msg-notification-container"]';

/* The chat list, by its rows: the search field and the filters over it say
   nothing about anybody. */
const ROW = ':is(#pane-side, #side) :is([role="row"], [role="gridcell"], [role="listitem"])';

/* A face with a name beside it, which is what every list of people is made of,
   and what stands over a picture or a profile photo to say whose it is. */
const PERSON = '[data-testid="cell-frame-container"]';

/* Everything WhatsApp opens beside the chat or over it: Archived, New chat,
   Status and Calls on the left, contact info, a group's members and the search
   of a chat on the right; "Forward to" and who reacted, over the page; the
   names an @ brings up. */
const OVER = '.app-wrapper-web > span';
const ASIDE = `:is([data-testid^="drawer-"], ${OVER}, [aria-modal="true"], #wa-popovers-bucket)`;

/* One picture, or one status, over the whole window. */
const VIEWER = '[data-animate-media-viewer]';
const STATUS = '[data-animate-status-viewer]';

/* What is being passed on, under the chats it can go to: its picture, and beside
   that what it is and its words, or the field for new ones. */
const PASSED_ON = '[data-testid="chat-modal"] > div + div > div + div > div';

/* What stays over the chats while they are read: a video, or a call, in a frame
   that can be moved about. A call can also have a window to itself, and there
   it comes after the box that its menus open in. */
const FLOATING = '[data-testid="move_resize_component"]';
const CALL = `:is(${FLOATING}, #wa-web-voip-popover-portal + div)`;

const LINE = `:is([role="row"], [role="gridcell"], [role="listitem"], button, ${PERSON}, ${MESSAGE},
  ${REPLY}, ${PASSED_ON}, ${VIEWER} > div, ${STATUS})`;

/* What is about to be sent, beside the list or, for a status, over the page. */
const DRAFT = ':is([data-testid="drawer-middle"], [data-testid="status-media-editor-flow"])';
/* A field that words are written in, by the marks of the editor WhatsApp has in
   all of them: under the chat, over a message that is being changed, with one
   that is passed on, under a picture, for a status. */
const FIELD = '[data-lexical-editor]';

/* And one profile photo, which has no mark of its own: a box that is left to
   right in every language, in what WhatsApp lays over the window. */
const PHOTO = `${OVER} [dir="ltr"]`;

const byId = (...ids) => ids.map(id => `[data-testid="${id}"]`);

/* A face is an <img>, the <image> of an svg, a <video> where it moves, or the
   letters that stand for one. An emoji is an <img> too, of one empty pixel. */
const FACE = ['img:not([src^="data:image/gif"])', 'image', 'video', 'foreignObject',
  ...byId('profile-first-initial', 'profile-second-initial')];

/*
 * [where, what is covered there, by how many pixels, the line it is read with]
 *
 * The line is what the pointer has to be over to uncover it: the whole of what
 * the eye takes for one -- a bubble, a row, the header. Where none is given,
 * each thing is one by itself. Pointed at, a thing is always uncovered.
 *
 * The larger a thing is drawn, the more it takes: what hides the words of a
 * picture in a bubble leaves them readable in the same picture over the window.
 * Where two lines name one thing, the larger amount is the one it gets. Letters
 * get half their own size where that is more -- a text status is written in
 * ones four times as large as a message, and view.font-size is the reader's.
 */

/* What was said, and shown: covered whenever the screen is. */
const SAID = [
  /* All there is in a bubble, and not the bubble: its shape stays sharp. */
  [MESSAGE, ['> div > div'], 8, MESSAGE],
  [REPLY, ['> div + div > div'], 8, REPLY],
  /* Not in the header, whose names and face are the ones below. */
  ['#main', ['div[data-pre-plain-text]', 'span.selectable-text:not(header *)',
    ...byId('quoted-message', 'compose-box-link-preview')], 8, SPOKEN],
  /* The pinned message, over the chat. */
  ['#main', byId('conversation-subheader'), 8],
  ['#main', ['img:not(header *)', 'image:not(header *)', 'video'], 20, SPOKEN],
  /* The ones that are the background of a box: a video, a GIF, the first page
     of a document. */
  [MESSAGE, byId('video-content', 'image-thumb-gif', 'document-thumb'), 20, MESSAGE],
  /* A picture, or the first page of a document, by where it comes from: it has
     not been anywhere yet, and a face or a drawing is fetched. */
  [DRAFT, ['img:not([src^="http"], [src^="data:image/gif"])', 'canvas', 'video'], 32],
  /* The document's name. */
  [DRAFT, ['[data-testid="media-editor-preview-close"] + div'], 8],
  [FIELD, ['[data-lexical-text]'], 8, FIELD],
  /* The picture is the background of a box with no mark on it. A box that is
     alone there is no picture: it is the words, or the field. */
  [PASSED_ON, ['> div:first-child:not(:last-child)'], 12, PASSED_ON],
  [PASSED_ON, ['> div > span + div'], 8, PASSED_ON],
  /* What a poll asks, and what can be answered, over who answered it. */
  ['[data-testid="poll-details-drawer"]', ['span.selectable-text'], 8],
  /* All of "Media, links and docs", and the strip under an open picture. */
  ['', byId('media-canvas'), 20],
  /* Not its first line, which has what can be done with the picture. */
  [VIEWER, ['> div:not(:first-child)'], 32],
  [FLOATING, ['video', 'iframe'], 32, FLOATING],
  /* What is in the player, which has no height of its own: what a filter is put
     on is what everything in it is laid out by. */
  [STATUS, ['[data-testid="status-player-uie"] > div'], 32, STATUS],
  [STATUS, byId('status-side-card'), 20, STATUS],
];

/* Who with, and the last thing they said: the chat list, the header, and every
   other list there is. */
const WHO = [
  [ROW, ['span[title]', 'span[dir]', ...byId('cell-frame-title', 'last-msg-status')], 7, ROW],
  [ASIDE, ['span[title]', 'span[dir]', 'span.selectable-text'], 7, LINE],
  /* The number of somebody who goes by a username: it stands in a section of
     its own, under a title that has the mark. */
  [ASIDE, ['[data-testid="section-phone-number"] + div'], 7, LINE],
  [PERSON, ['span[title]', 'span[dir]'], 7, PERSON],
  ['header', ['span[title]', 'span[dir]'], 7, 'header'],
  /* The chat that "View replies" is about, on a line under the title. */
  ['[aria-modal="true"] header + div', ['> span'], 7],
  [NOTICE, ['span[dir]'], 7, NOTICE],
  [ROW, [...FACE, ...byId('chat_list_last_msg_media_thumb')], 10, ROW],
  /* The user's own status is no row like the others, and its picture is the
     background of a box. */
  [ASIDE, [...FACE, ...byId('status-row-cell'),
    '[data-testid="status-header"] [data-testid="status-thumbnail"]'], 10, LINE],
  [PERSON, FACE, 10, PERSON],
  ['header', FACE, 10, 'header'],
  [PHOTO, ['img', 'video'], 32],
  /* In a call a name can be no more than words in a box with a mark, and what
     the camera sees is drawn on a canvas. */
  [CALL, ['span[title]', 'span[dir]', ...byId('voip-call-participant-info-name', 'voip-call-header-name',
    'voip-strip-participant-name', 'voip_participant_info_overlay', 'voip-floating-reaction-name',
    'voip_group_audio_to_video_overlay_title')], 7, CALL],
  [CALL, FACE, 12, CALL],
  [CALL, ['canvas'], 32, CALL],
];

const at = (...parts) => parts.filter(Boolean).join(' ');

/* :not() of ids that nothing has, for their weight: the places above weigh one
   at most, so a large amount wins over a small one and the pointer over both. */
const cover = (classes, lines) => lines.map(([where, things, px]) => `
${things.map(what => at(`body${px > 12 ? ':not(#_#_)' : ''}${classes}`, where, what)).join(',\n')} {
  filter: blur(max(${px}px, 0.5em)) !important;
  transition: filter 0.18s cubic-bezier(0.4, 0, 0.2, 1);
  user-select: none !important;
}`).join('');

const POINTED_AT = 'body:not(#_#_#_).wa-privacy-active.wa-privacy-hover';
/* WhatsApp's svgs let the pointer through, to the box they stand in. */
const pointed = what => (/^(image|foreignObject)/.test(what) ? `:hover > svg ${what}` : `${what}:hover`);
/* :hover comes first, because next to nothing on the page is pointed at: that
   settles most of these before the longer half is looked at. */
const uncover = lines => `
${lines.flatMap(([where, things, , line]) => things.flatMap(what => [
    line !== where && at(POINTED_AT, where, pointed(what)),
    line && at(POINTED_AT, line !== where && where, `:hover:is(${line})`, what),
  ])).filter(Boolean).join(',\n')} {
  filter: none !important;
}`;

const PRIVACY_CSS = `
/* WhatsApp Desktop - Privacy Shield */${cover('.wa-privacy-active', SAID)}${
  cover('.wa-privacy-active.wa-privacy-contacts', WHO)}
${uncover([...SAID, ...WHO])}
`;

/* The same for a call in a window of its own, by a mark of this client's and
   not by the classes: WhatsApp dresses that window in the ones its page has on
   when it opens, and takes none of them off again. */
const CALL_CSS = PRIVACY_CSS.replace(/\.wa-privacy-(\w+)/g, '[data-wa-shield~="$1"]');

class PrivacyManager {
  constructor(config) {
    this.config = config;
    this.manualStealth = !!config.get('privacy.stealth');
    /* Read as "on only if asked", matching the default, so a config file
       written before this key existed does not come back blurring on every
       alt-tab. The two below are the other way round and read as "on unless
       turned off", because their default is on. */
    this.autoBlur = config.get('privacy.auto-blur') === true;
    this.hoverReveal = config.get('privacy.hover-reveal') !== false;
    this.blurContacts = config.get('privacy.blur-contacts') !== false;
    this.windowFocused = true;
  }

  isBlurred() {
    if (this.manualStealth) return true;
    if (this.autoBlur && !this.windowFocused) return true;
    return false;
  }

  toggleStealth() {
    this.manualStealth = !this.manualStealth;
    this.config.set('privacy.stealth', this.manualStealth);
    this.config.save();
    return this.isBlurred();
  }

  setWindowFocus(focused) {
    this.windowFocused = !!focused;
    return this.isBlurred();
  }

  getClasses(blurred = this.isBlurred()) {
    const classes = [];
    if (blurred) {
      classes.push('wa-privacy-active');
      if (this.hoverReveal) classes.push('wa-privacy-hover');
      if (this.blurContacts) classes.push('wa-privacy-contacts');
    }
    return classes;
  }

  /* What a call in a window of its own is marked with. It is covered by the key
     and not by the focus being elsewhere, which is what it was moved out for:
     to be watched while something else is worked in. Behind the passcode all of
     it is, and pointing at it uncovers nothing. */
  getCallMarks(locked = false) {
    if (locked) return 'active contacts';
    return this.getClasses(this.manualStealth).map(name => name.replace('wa-privacy-', '')).join(' ');
  }

  getInjectScript() {
    const classes = this.getClasses();
    const classStr = JSON.stringify(classes);
    return `(() => {
      const cls = ${classStr};
      const targets = ['wa-privacy-active', 'wa-privacy-hover', 'wa-privacy-contacts'];
      targets.forEach(c => document.body.classList.remove(c));
      cls.forEach(c => document.body.classList.add(c));
    })();`;
  }
}

module.exports = {
  PRIVACY_CSS,
  CALL_CSS,
  PrivacyManager,
};
