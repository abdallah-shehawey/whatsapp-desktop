/*
 * The user stylesheet -- what little of it is left.
 *
 * This file used to impose the desktop font on the whole page with a universal
 * !important rule at user origin. That job moved to fontconfig (src/fonts.js),
 * where it costs nothing per element; what stays here is only what CSS is the
 * right tool for. The `stack()` helper is still exported because the diagnostic
 * probe in debug.js re-applies the old rule to measure what it used to cost.
 */
/* Emoji and Arabic have to be named in the stack even though the desktop font is
   the point. A display face like PoetsenOne carries no Arabic and no emoji at
   all, and a character its first family lacks is resolved down the list. */
const FALLBACKS = [
  'system-ui',
  '"Noto Sans Arabic"',
  '"Noto Color Emoji"',
  '"Apple Color Emoji"',
  '"Segoe UI Emoji"',
  'sans-serif',
];

const quote = family => `"${String(family).replace(/"/g, '')}"`;
/* `lead` is put in front and dropped from the tail, so naming the Arabic face
   first for right-to-left text does not leave it named twice. */
const stack = (family, lead) => {
  const wanted = [quote(family), ...FALLBACKS];
  const list = lead ? [quote(lead), ...wanted.filter(f => f !== quote(lead))] : wanted;
  return list.join(', ');
};

/* Arabic descenders against WhatsApp's line boxes.
 *
 * WhatsApp draws its list rows and its bubbles into boxes it clips with
 * overflow:hidden, sized for Latin. The bowl of a final ن or ي hangs further
 * below the baseline than that leaves room for, so the tails were shorn off and
 * "يعني" could read as "يعن ،".
 *
 * The fix is a wider CLIP, never a taller line. Padding grows the box that
 * overflow:hidden cuts against and a negative margin hands the space straight
 * back, so every row keeps the height WhatsApp Web gave it. Raising line-height
 * instead does fix the tails, and it moves every Arabic line off the rhythm the
 * page was designed on -- and in a bubble it lands on a span inside a div pinned
 * at 19px, which shears five pixels off every line. That version shipped once
 * from the GTK client and came straight back out.
 *
 * There is no switch for this. It was one for a while, and a switch for
 * "should the letters have their tails" is not a preference -- an owner who
 * turns it off gets a bug back, and one who never finds it reads shorn Arabic
 * for ever. The same goes for MESSAGE_BIDI below.
 */
const ARABIC_CLIP = `
/* The clipping box in a bubble is the div directly under .copyable-text. */
#main div.copyable-text:not([contenteditable]) > div {
  padding-bottom: 0.2em !important;
  margin-bottom: -0.2em !important;
}
/* The chat list is deliberately NOT touched. WebKit sized a line box from the
   primary font alone, so Arabic arriving as a fallback was measured against a
   face that has none of it and fell outside the box; Chromium measures the line
   against every font actually used in it, so the rows size themselves. If Arabic
   ever does get shorn in the list here, the rule that belongs is this same clip
   widening on "#pane-side div:has(> span[title])" -- never a line-height, which
   in the GTK client shifted every Arabic line off the page's own rhythm. */

/* The composer clips the same way. A taller line box here is a trap: WhatsApp
   already sets 1.47em on it, and one pixel of overflow makes the box scrollable,
   so every keystroke scrolled the caret back into view and the text twitched. */
[contenteditable="true"] {
  padding-bottom: 0.35em !important;
  margin-bottom: -0.35em !important;
}`;

/*
 * Room for the Send arrow in the reply box under a story.
 *
 * Measured on the live client (WhatsApp Web, December 2026): the box is a pill
 * with 16px of padding at each end, the editable fills it, and once there is
 * text in it a Send button is mounted as a direct child of the pill,
 * position:absolute, inset-inline-end 8px, 24px wide. Nothing reserves room for
 * it. English starts at the far end from it and only runs underneath once the
 * line is long. Arabic starts at the right margin, right where the button sits,
 * so the arrow covered the first letter typed: "ال send بتبقي جايه علي الكلام".
 *
 * So the editable gives up the space the arrow takes, at the end of the pill
 * the arrow is on. That is inline-end, the same side WhatsApp positions it on.
 * Before anything is typed the same slot holds the quick-reaction emoji, also
 * buttons that are children of the pill, and the box is empty then, so the
 * margin costs nothing.
 *
 * The chat composer is NOT matched: its buttons sit in flex columns beside the
 * editable, never as children of the box around it. Checked on the live page
 * with text in both, and only the story box matched.
 */
const STORY_REPLY = `
div:has(> button) > div > [contenteditable="true"] {
  margin-inline-end: 28px !important;
}`;

/*
 * Which way each line of a message reads, and which margin it sits against.
 *
 * All of this was measured on the live client, on the very messages that were
 * reported. Guessing at it produced three wrong fixes in a row, so the shape of
 * a message body is written down here in full:
 *
 *   div.copyable-text                       -- the message body
 *     div                                   -- direction ltr, text-align start
 *       span.selectable-text[dir=ltr|rtl]   -- INLINE, unicode-bidi isolate,
 *         span   "first line\\n"            white-space pre-wrap. WhatsApp
 *         span   "\\n"                      splits the text at every newline and
 *         span[dir=rtl] "…\\n"              gives each piece a span of its own.
 *         span   "last line, no newline"    Those pieces are display:block --
 *       span[aria-hidden] "6:03 PM"         except the last, which stays inline.
 *
 * A PICTURE'S CAPTION is the same body in a different place, and that is why
 * the rules below are not scoped to #main and not scoped to div.copyable-text
 * either. Measured on the live client, in the conversation and in the viewer
 * that opens when the picture is clicked:
 *
 *   div                                     -- plain, direction ltr
 *     span.selectable-text.copyable-text     -- INLINE, isolate, pre-wrap
 *       span "first line\n" ...              the same line spans as above
 *
 * The class that says "this is a message body" is on the SPAN here and there is
 * no div.copyable-text immediately above it -- the bubble's is three divs up,
 * and the media viewer is mounted outside #main altogether. So the selector
 * that fixed a bubble reached neither of them, and an Arabic caption wrapped
 * the wrong way round in both: "لما حد بعت صوره وبعدها كلام السطر التاني جه
 * شمال مع انه بييجي يمين". Naming the span rather than its ancestors reaches
 * every one of the three, and it was checked against what else carries those
 * classes: 75 of them on a loaded page, 21 message bodies and 54 nested inside
 * one -- a link, a mention, a bold run -- which the child combinator excludes,
 * and the composer, which is a <p> under [contenteditable].
 *
 * Four separate faults, and each needs a different part of the rules below.
 * The fourth is the last line of a message and its note sits with its rule,
 * because it is the one that turns on the last piece being INLINE.
 *
 * ONE. WhatsApp marks a line dir="rtl" when it runs the other way from the
 * message -- and then puts `text-align: end` on that very span. On a
 * right-to-left line `end` is the LEFT margin, so every Arabic line inside an
 * English message was flush left while the English lines were flush right. That
 * is the report: "الانجليزي بقي علي اليمين والعربي بقي علي الشمال". The same
 * class lands on the <li> of a bulleted list, with the same result.
 *
 * TWO. A message that is all Arabic has nothing marked at all: the last piece
 * of it is an INLINE span, so the block that lays its lines out is
 * span.selectable-text, which is itself inline -- and the block above THAT is
 * the div, which is left-to-right. So the first line of a wrapping Arabic
 * message filled the width and looked right, and every line after it was flush
 * left. Making span.selectable-text display:block puts the message in a box of
 * its own, whose direction is the one WhatsApp worked out for the message.
 *
 * THREE. The timestamp is an invisible inline span that reserves room at the
 * end of the last line for the real clock, which is drawn over it. "End" in a
 * left-to-right block is the right margin -- which is exactly where a
 * right-to-left last line puts its text, so the clock sat on top of the words:
 * "الساعه لازقه في اخر سطر في الرساله". Once the body is display:block that
 * span is pushed onto a line of its own and cannot collide with anything.
 *
 * `unicode-bidi: plaintext` is what makes a line take its direction from its
 * own first strong character rather than from the message's, so a line that
 * opens with an emoji, a bullet or a bracket still reads the way its words do.
 * It goes on the line spans and NOT on span.selectable-text, and that
 * distinction cost an afternoon: plaintext on an INLINE box makes it an
 * isolate, an isolate contributes no direction to the paragraph around it, and
 * a paragraph with no direction in it falls back to left-to-right. Put
 * plaintext on the body and the last inline line hides the only Arabic in the
 * box from it, so `text-align: start` resolves to left and the fix undoes
 * itself. Measured, both ways round: with `isolate` on the body the lines came
 * back flush right (0px from the right margin), with `plaintext` they were
 * flush left.
 *
 * What plaintext costs, and it is left as it is: a line with NO strong character
 * in it -- one that is nothing but emoji -- has no direction to take, and rules
 * P2/P3 of the bidi algorithm end at left-to-right. So the emoji line at the
 * foot of an Arabic message sits against the left margin while the words above
 * it sit against the right. Measured on both surfaces, so at least they agree:
 * flush left in a bubble and flush left in a community thread. There is no CSS
 * for "plaintext, but fall back to this element's direction", and the
 * alternative is worse -- taking the direction from the message would put a
 * whole English line inside an Arabic one on the right, which is the report
 * this rule exists to answer.
 *
 * !important throughout, and not for emphasis: this sheet is inserted at USER
 * origin, where a normal declaration loses to the page's own. Only an important
 * one at user origin outranks an author rule -- which `text-align: end` is.
 */
/* A message body wherever it is drawn: a bubble, a picture's caption under it,
   and the caption again in the viewer the picture opens into. WhatsApp puts
   both classes on the one span and nests the links, mentions and bold runs
   inside it under spans of their own, which the child combinator leaves alone.
   The composer is a <p>, and [contenteditable] keeps this off it either way. */
const BODY = 'div:not([contenteditable]) > span.selectable-text.copyable-text';

const MESSAGE_BIDI = `
/* The body of a message: a box of its own, aligned to the start of the
   direction WhatsApp worked out for it. */
${BODY} {
  display: block !important;
  unicode-bidi: isolate !important;
  text-align: start !important;
}
/* Each line in it: its own direction, from its own first strong character, and
   the start margin of that direction. Arabic right, English left, whatever
   either of them happens to begin with. */
${BODY} > span,
${BODY} ul,
${BODY} li {
  unicode-bidi: plaintext !important;
  text-align: start !important;
}
/* Digits have no strong direction. The page marks lines containing Arabic-
   Indic numerals but no letters, so they sit with Arabic text while English
   and emoji-only lines retain their existing alignment. */
${BODY}[data-wa-arabic-numeric],
${BODY} > span[data-wa-arabic-numeric] {
  direction: rtl !important;
  unicode-bidi: isolate !important;
  text-align: right !important;
}
/* A phone number on its own -- marked by src/page/phone-numbers.js, because
   CSS cannot ask what the text is. Digits and "+" have no direction, so in a
   box that resolved right-to-left (the rows of a shared contact card, and of
   the list of a contact's numbers) the number came out group by group from the
   right: "5678 1234 10 20+". A left-to-right isolate of its own puts it back in
   order, as a block on the card or inline inside an Arabic line, and the line
   around it is untouched. It sits at the start of the interface: left in
   English, right in Arabic. */
:is(span, div).selectable-text.copyable-text[data-wa-phone-number] {
  direction: ltr !important;
  unicode-bidi: isolate !important;
  text-align: left !important;
}
html[dir="rtl"] :is(span, div).selectable-text.copyable-text[data-wa-phone-number] {
  text-align: right !important;
}
/* A reaction not seen yet in this chat -- marked by src/page/reaction-marks.js
   with the emoji itself, because CSS cannot know which (issue #31). It stands
   in front of the name, where a long name's ellipsis cannot cut it off, and
   is gone once the reaction is seen. It is not the unread number and does not
   look like it. */
#pane-side span[title][data-wa-reaction]::before {
  content: attr(data-wa-reaction);
  display: inline-block;
  margin-inline-end: 0.3em;
  font-size: 0.9em;
  line-height: 1;
  vertical-align: baseline;
}
/*
 * FOUR, and it is the last line of every message: the piece WhatsApp leaves
 * INLINE, which is the one line above that cannot place itself.
 *
 * text-align does nothing on an inline box. Every other piece is a block of
 * its own and the rule above lands on it, but the last piece is laid out in the
 * line box of the body around it -- so it takes the body's base direction, and
 * the body's is the one WhatsApp worked out for the WHOLE MESSAGE from its
 * first line. A message that opens in Arabic is dir="rtl", and its last line is
 * pushed to the right margin whatever its own words are. That is the report:
 * an Arabic greeting, English after it, every English line correct except the
 * last one. Measured in Electron on the shape written above, body 420px wide,
 * text extents against the body's own box:
 *
 *     line                  shipped          with the rule below
 *     "مرحبا بالعالم"       0px off RIGHT    0px off RIGHT   (block, unchanged)
 *     "Hello world here"    0px off LEFT     0px off LEFT    (block, unchanged)
 *     "and english again"   0px off RIGHT    0px off LEFT    <- the last line,
 *                           295px of empty box beside it        inline until now
 *
 * The other way round is the same fault and the reporter did not see it: an
 * English message ending in Arabic put that Arabic line 0px off the LEFT, which
 * is where the eye expects a left-to-right message to start, so nothing looked
 * wrong. Both are the body deciding for a line that has a direction of its own.
 *
 * So the last piece is made a block like its siblings, and then the rule above
 * reaches it: its own direction, its own margin, and the body's direction stops
 * mattering to it. Measured: no case grows -- every height is what it was,
 * because the piece carries no trailing newline and takes no line of its own.
 *
 * TWO GUARDS, and neither is tidiness.
 *
 * :not(.quoted-mention) keeps this out of the preview above a reply. That
 * preview is a body too, it is INLINE on purpose when an icon shares its line
 * (see the note below), and a block inside it cannot share that line: measured
 * without the guard, a quoted voice note went from 24px to 38px -- the storey
 * that rule was written to take back.
 *
 * :not(.selectable-text) is the line pieces against everything else a body
 * can hold directly. A piece is a plain span; a link, a mention and a bold run
 * wear selectable-text copyable-text themselves -- 54 of them against 21 bodies
 * on the page this was counted on. A message that is one line ending in a
 * mention has that run as its last child, and without the guard the mention
 * would drop onto a line of its own. Measured with it: untouched.
 *
 * What it costs, and it is the cost already written down above: a last line
 * with no strong character in it -- one that is nothing but emoji -- has no
 * direction to take, rules P2/P3 end at left-to-right, and it goes to the LEFT
 * margin under an Arabic message where it used to borrow the body's right. That
 * is the emoji line in the MIDDLE of a message behaving the same way today, so
 * this makes the two agree rather than inventing a new rule; the alternative is
 * the fault this whole block exists to answer.
 */
${BODY}:not(.quoted-mention) > span:last-child:not(.selectable-text) {
  display: block !important;
}
/* A bulleted list, and the side its bullets need room on.
 *
 * A line that begins "• " is not text to WhatsApp: it builds a real
 * <ul dir="ltr"> of <li dir="auto">, draws the bullet as a ::before rather than
 * a marker (list-style-type is none), and lays the gutter out to the left --
 * the list carries an inline-start margin and each item a padding-left, both of
 * which are the LEFT under the dir="ltr" it puts on the list. An Arabic item
 * resolves right-to-left from its own text, so its bullet is drawn at the RIGHT
 * margin, where nothing reserved it any room. Measured on the reported message:
 * every list line started 3.96px OUTSIDE the bubble's clipping box -- the width
 * of the 4px gap the ::before carries as margin-right -- and overflow:hidden
 * sheared the bullet and the first letter off each of them. That is the report,
 * "العربي اول كذا حرف من كذا سطر بيتاكل": only the bulleted lines, and only in a
 * message long enough for the bubble to reach its full width, because a bubble
 * narrower than that simply grew by the 4px instead.
 *
 * So the list is turned round -- direction, rather than a margin of our own,
 * because the indent WhatsApp puts on it is a logical one and flipping the
 * direction moves it to the side the items read from without this file having
 * to know how wide it is. The item's own gutter is physical and has to be
 * named: 12px, which is what WhatsApp asks for on the other side. Measured
 * after: 16px of slack inside the box, bullets drawn, nothing sheared.
 *
 * :dir() is what keeps this off an English list -- it matches the direction
 * the item actually resolved to, which for dir="auto" is the only place that
 * answer exists. An ordered list is deliberately not included: its numbers are
 * real ::markers and it was measured NOT to overflow when its items run
 * right-to-left. */
${BODY} ul:has(> li:dir(rtl)) {
  direction: rtl !important;
}
${BODY} li:dir(rtl) {
  padding-left: 0 !important;
  padding-right: 12px !important;
}
/* And the gap between a bullet and its words, which WhatsApp writes as
   margin-right -- the far side of the bullet once the line reads the other
   way. The logical form is the same 4px in a left-to-right list. */
${BODY} li::before {
  margin-right: 0 !important;
  margin-inline-end: 4px !important;
}
/* The quoted message above a reply, which wears the same two classes -- and the
 * one place where making a body a block is wrong.
 *
 * Measured on the live client: the preview WhatsApp draws for the message being
 * replied to is span.quoted-mention.selectable-text.copyable-text, so the BODY
 * selector matches it, and display:block puts it on a line of its own. For a quoted
 * text message that is exactly right -- the span is its parent's ONLY child, so
 * the block is the whole preview and its own direction places it, which is what
 * puts an Arabic quote against the right margin.
 *
 * A quoted voice note, photo or video is drawn differently: WhatsApp puts a
 * 20x20 inline-block icon in front of the span, and a block after an inline
 * cannot share its line. So "microphone 0:20" came apart into two lines and a
 * reply to a voice note grew a storey -- measured on the reported bubble,
 * 63x124px, with "You", the microphone and "0:20" stacked one under the other.
 *
 * The exception is the sibling, not the icon: a preview that is not alone in its
 * box goes back to the inline WhatsApp drew, where the icon and the words share
 * a line and the parent's own ellipsis cuts it. Nothing is said about direction
 * there -- what such a preview holds is a duration or the word "Video", which
 * has none to take. The name of a contact or a place has one: see QUOTE_ICON.
 *
 * It is spelled out of BODY rather than written short, and that is not tidiness:
 * both rules are important and in the same sheet, so the one that wins is the
 * more specific one. "span.quoted-mention:not(:only-child)" is a class and a
 * pseudo-class against BODY's three classes, and it lost -- measured, the
 * preview came back display:block with the rule in the sheet. */
${BODY}.quoted-mention:not(:only-child) {
  display: inline !important;
}
/* A community thread -- the panel behind "6 replies" -- and why its lines need
   a rule of their own. It is mounted OUTSIDE #main, in a [role="dialog"], and
   its shape is not a bubble's:

     div[data-testid="comment-row"]      -- one reply
       div[data-testid="group-chat-profile-picture"]
       div ... span  "Youssef"  "+20 …"  "11:44 AM"   -- the sender line
       div                               -- block, direction ltr, text-align start
         span.selectable-text.copyable-text[dir=auto]  -- INLINE, isolate,
                                            white-space: PRE-LINE, and the whole
                                            message in it, newlines and all.

   WhatsApp does NOT split a thread reply into a span per line the way it splits
   a bubble -- measured: 6 reply texts, 0 nested spans, the newlines still in the
   text node. So there are no line spans to hang plaintext on, and it goes on
   the block itself, where pre-line has already made each newline a forced break
   and therefore a bidi paragraph of its own. That is the OPPOSITE of the rule
   above, where plaintext on the body undoes the fix, and the difference is the
   pre-line span: measured, three ways round, on a box widened to leave slack on
   both sides, so that a flush line reads in either direction --

     the line              as shipped   isolate   plaintext
     "سطر عربي"                left       right     right
     "وسطر تاني اقصر"          left       right     right
     "Hello world here"        left       left      left
     "مرحبا بالعالم"           left       left      RIGHT   <- the only one that
     "and english again"       left       left      left       gets all three
     "(emoji) مرحبا بك"        left       right     right
     "(emoji) welcome"         left       RIGHT     left
     "https://example.com/x"   left       left      left
     "الرابط ده مهم"           left       left      right

   isolate gets the all-Arabic reply right and nothing else: the span carries
   dir="auto", so ONE direction is worked out for the whole message from its
   first strong character, and every line of a mixed one is dragged to that
   side. The timestamp needs nothing here -- it is drawn in the sender line
   above, not reserved at the end of the last one.

   It is spelled out of BODY for its weight, like the quoted message above: a
   reply is a BODY as well, both rules are important, and written short this one
   lost its plaintext to the isolate meant for a bubble: the line of that table
   that only plaintext gets right was back at the left. A reply that is nothing
   but Arabic digits is left to the rule for those.

   The descender clip is not repeated for this panel and does not need to be:
   every box from the text up to the scroller is overflow: visible, so there is
   nothing here to shear a final ن against. */
[data-testid="comment-row"] ${BODY}:not([data-wa-arabic-numeric]) {
  display: block !important;
  unicode-bidi: plaintext !important;
  text-align: start !important;
}
/* The number after the name, in that sender line. A bubble has it in a span
   with a direction of its own; here it has none and takes the interface's, so
   in Arabic it came out group by group from the right. */
[data-testid="comment-row"] span > div + span {
  direction: ltr !important;
  unicode-bidi: isolate !important;
}
/* Every list of names, which is a column and is drawn the way the interface is.
 *
 * A conversation is the words themselves and they are laid out the way they
 * read; the list beside it is furniture -- a column of rows with a picture at
 * one end, a name at the top and a time at the other end -- and that column is
 * drawn one way round whatever the names in it happen to be. Arabic names were
 * hanging off the right margin while the English ones started at the left, so
 * there was no column at all: "خلي مكان الاسماء في نفس مكان الانجليزي ... بس
 * يكون مكتوب صح".
 *
 * MEASURED on the live list, 2026-09-03, because the shape is not what a first
 * guess says it is:
 *
 *   span[title][dir="auto"]   the NAME. display: BLOCK, so it fills the row and
 *                             places its own text; direction resolves per name,
 *                             rtl for an Arabic one. WhatsApp aligns it to the
 *                             START of that direction, which on an Arabic name
 *                             is the RIGHT margin. There is no dir="rtl" anywhere
 *                             in this pane -- a rule written for one matches
 *                             nothing, which is what the rule this replaced did.
 *   span[title] with NO dir   the PREVIEW. A flex box the page leaves ltr, with
 *                             the message wrapped in explicit bidi controls, so
 *                             it already starts at the left and needs nothing.
 *
 * Text extents, before -- Range.selectNodeContents on each name, against its own
 * box: every Arabic name sat 0px off the RIGHT edge (28, 80, 180, 221, 244px of
 * empty box to its left), every Latin one 0px off the left.
 *
 * So the box is left-aligned and NOTHING is said about direction: the span keeps
 * the direction WhatsApp worked out, the words are still ordered right to left
 * and still shaped, and a name too long for the row still fills it and is cut
 * at its own end. Alignment is where the text sits in the box; direction is
 * what the letters do. Only the first is being answered here.
 *
 * !important because this sheet is at user origin, where a normal declaration
 * loses to the page's own -- and the alignment being corrected here is the
 * page's own.
 *
 * AND THE SAME LIST WITH THE INTERFACE IN ARABIC, which is the other half of
 * this and was missing: "لما يكون الواتس عربي ... يكون اتجاه اسامي الناس في
 * الشات كلهم نفس اتجاه الاسامي العربي".
 *
 * WhatsApp Web takes the direction of the whole interface from the language,
 * and the language from a cookie -- measured on the live client: with
 * wa_web_lang_pref=en_GB the page carries dir="ltr" on <html>, with
 * wa_web_lang_pref=ar_AR it carries dir="rtl", the chat list moves to the right
 * of the window (#side at x=1130 of 1705, having been at x=65) and every row is
 * mirrored with it: the picture at the right, the time at the left.
 *
 * A hard "left" is the whole column pinned to the far side from the picture in
 * that layout. Measured with the rule above in the sheet and the interface in
 * Arabic: every name flush LEFT, with the empty part of the box on the RIGHT
 * where the row starts -- 200px of it on "Team php ITI 2026", 243px on "PCB
 * Community", 268px on "صنايعيه امبيديد". English and Arabic agreed with each
 * other and both disagreed with the row they sat in.
 *
 * So the side is the interface's, named twice rather than left to "start":
 * "start" on these spans resolves against the SPAN's own direction, which
 * dir="auto" works out per name -- which is the fault at the top of this
 * comment. :dir() asks the question of the row instead, where the answer is
 * the one WhatsApp put on <html>, and the names follow the column they are in.
 * Nothing is said about direction here either: an English name in an Arabic
 * interface still reads left to right, it just starts where the row does.
 *
 * AND THE CHAT LIST IS ONLY ONE OF THESE COLUMNS, which is what was still
 * missing: the same names are listed again when a message is forwarded, on the
 * Status tab, in the calls list, under New chat, and every one of them had the
 * fault the chat list was cured of -- "فيه حجات كتير انت مظبطتش فيها موضوع
 * الاسماء دا ... اظبط بقي خلي الموضوع في list الاسماء عام".
 *
 * The rule was scoped to #pane-side because that is where it was reported, and
 * the pane is one panel among many. Measured 2026-09-07 in the forward picker,
 * interface in English: Arabic names 0px off the RIGHT with the empty box to
 * their LEFT -- 153px on "صنايعيه امبيديد", 84px on "خريجين قسم كهرباء" --
 * while every Latin name sat 0px off the left. The chat-list bug exactly, on a
 * surface the rule could not see.
 *
 * So the scope is the ROW rather than the panel, and the row names itself:
 *
 *   [data-testid="cell-frame-title"]      the name
 *   [data-testid="cell-frame-label"]      the community above a group's name
 *   [data-testid="cell-frame-secondary"]  the line under it -- a chat's preview,
 *                                         a contact's About, a search match
 *
 * Measured on the live client with all of them mounted: 87 of 87
 * span[title][dir] on the whole page sit inside a cell-frame-*, and NONE of
 * them is in a conversation -- #main [data-testid^="cell-frame-"] is empty, so
 * a rule written this wide cannot reach a message. The same shape was found
 * under #pane-side, [data-testid="new-chat-drawer"],
 * [data-testid="status-list-drawer"], the calls tab (which re-uses #pane-side
 * and was therefore already right), the forward picker's [role="dialog"], the
 * search results and the group-info participants.
 *
 * The prefix is what makes it one rule instead of three, and cell-frame-label
 * is why it is a prefix and not cell-frame-title: 5 of the 76 names in the
 * chat list are community labels, and a selector aimed at the title alone would
 * have QUIETLY DROPPED them out of the column while claiming to generalise.
 *
 * None of the 252 rows on the page carries a dir attribute of its own, nor does
 * any ancestor up to <html> -- measured -- so :dir() on the row asks the same
 * question of the same element as :dir() on the pane did.
 *
 * #pane-side is kept beside it, and kept as a PAIR. Both spellings hit today;
 * the day WhatsApp renames cell-frame-*, the list the client is mostly used
 * through still reads correctly rather than every list breaking at once -- the
 * same reason the conversation scroller below is matched two ways. What must not
 * happen is one of the two pane rules being tidied away on its own: #pane-side
 * carries an id, so the plain one outranks the general :dir(rtl) rule (1,2,1
 * against 0,4,1) and an Arabic interface would pin the chat list back to the
 * left. Either both stay or both go.
 *
 * The third selector is a cascade collision, not a wider net. A contact's About
 * -- the line under the name under New chat -- wears selectable-text and
 * copyable-text and hangs off a plain div, so it matches BODY above and is
 * styled as though it were a MESSAGE: display block, plaintext, and
 * text-align START, which is the whole fault again. BODY is two classes and two
 * types, (0,3,2); the row rule is three attributes and a type, (0,3,1); so
 * WhatsApp's About lines went on sitting against the right margin under names
 * that had moved to the left -- measured, 9 of them in the New chat list,
 * "اللهم سنداً صالحاً" and "وَمـا فَقَدَ المرء" flush right in a column of
 * left-flushed names. Naming one of the two classes lifts the row rule to
 * (0,4,1) and settles it.
 *
 * BODY is left alone deliberately. It reaches this line and nothing else in a
 * list -- measured on a live page, 1 element in the whole document matched it
 * and it was this one, and the chat list's own previews matched it 0 times --
 * so the smaller change is to outrank it here rather than to carve list rows
 * out of the rule every message on the page depends on.
 *
 * AND A NAME DOES NOT ALWAYS CARRY A title, which is what the row rule above
 * still assumed. span[title][dir] was read off the chat list, where every
 * name happens to have one; the Communities tab draws a row whose name does
 * NOT -- "لما فتحت ال community مش مظبوطه". Measured 2026-09-07 with the tab
 * open and the interface in English: the five community-tab-community-cell
 * rows -- a community's OWN name, the heading over its groups -- hold a
 * cell-frame-title whose span has dir="auto" and no title attribute at all,
 * so the rule matched none of them and they kept WhatsApp's own start
 * alignment -- which is the fault at the top of this comment again. The four
 * Latin ones came out at 0px by luck, because start IS left for them; the one
 * Arabic community sat 29px off with its box empty to the left. The subgroup
 * rows under it (community-tab-subgroup-cell) DO carry a title, matched, and
 * were already flush at 0 -- so the two halves of one list disagreed.
 *
 * So the name is asked for by the box it is drawn in rather than by an
 * attribute it may or may not have: cell-frame-title is the name and
 * cell-frame-label the community above it, and inside those two, any span
 * with a direction is the name. The [title] spelling stays for the PREFIX
 * rule, and that is the whole point of keeping both -- cell-frame-secondary
 * is the line underneath, and it is a message preview far more often than it
 * is an About. Dropping [title] from the prefix would have swept every
 * Arabic preview in the chat list into the column too, and a preview is what
 * somebody SAID: 68 of the 71 secondary lines on the live page carry no title,
 * and none of them is a name. The title/label rules are the ones that widen;
 * the prefix rule stays exactly as narrow as it was.
 *
 * The info drawer has the same line with no row around it, and answers to a
 * rule of its own: see DRAWER_TEXT below. */
#pane-side span[title][dir],
[data-testid^="cell-frame-"] span[title][dir],
[data-testid^="cell-frame-"] span[title][dir].selectable-text,
[data-testid="cell-frame-title"] span[dir],
[data-testid="cell-frame-label"] span[dir] {
  text-align: left !important;
}
#pane-side:dir(rtl) span[title][dir],
[data-testid^="cell-frame-"]:dir(rtl) span[title][dir],
[data-testid^="cell-frame-"]:dir(rtl) span[title][dir].selectable-text,
[data-testid="cell-frame-title"]:dir(rtl) span[dir],
[data-testid="cell-frame-label"]:dir(rtl) span[dir] {
  text-align: right !important;
}`;

/*
 * The names, the bio and the other single lines in a drawer, and the card a
 * group opens with. Each is a span.selectable-text.copyable-text on a plain
 * div, so BODY above takes it for a message and puts it at the start of its
 * own words. That is a third side beside the two WhatsApp has: a bio in Arabic
 * went to the right margin under a name at the left -- "ما تظبط ال bio بالمره
 * يعم يبقي تحت الاسم" -- and the name of a group or a community, which WhatsApp
 * centres under its picture, went to one side of it.
 *
 * So each stands where its own box puts it: in the middle where WhatsApp
 * centres, and at the interface's side everywhere else. That is what
 * match-parent means, and it is not inherit: an inherited `start` would ask the
 * words for the side again. Chromium has it under the prefix only.
 *
 * A drawer draws real messages as well (Message info, starred messages), and
 * rows with a name and a line under it. Those keep their own rules:
 * msg-container and cell-frame-* are how the two are told apart. A description
 * is a text and not a line, so its lines keep a side each. A selectable text
 * has a second word in its data-testid, "pushname-input-read-only
 * selectable-text", which is why neither name below is asked for whole.
 */
const IN_DRAWER = ':is([data-testid="drawer-left"], [data-testid="drawer-right"])';
const GROUP_CARD = `${BODY}[data-testid~="group-notification-context-card-description"]`;
const DRAWER_TEXT = `
${IN_DRAWER} ${BODY}:not(
  [data-testid="msg-container"] *, [data-testid^="cell-frame-"] *),
${IN_DRAWER} ${BODY}[data-testid*="-read-only"]:not([data-testid*="description"]) > span,
${GROUP_CARD},
${GROUP_CARD} > span {
  text-align: -webkit-match-parent !important;
}`;

/*
 * The icon of a contact, a photo or a place, and the words it goes with.
 *
 * The line under a chat's name is a flex box that runs the way the interface
 * does: the icon, then the words, which fill what is left of it. An Arabic name
 * sent as a contact went to the right margin and left its icon alone at the
 * other one: "حط الايقونه بتاعه انه جهه اتصال جنب الكلام يعني لو الاسم عربي ...
 * الايقونه تكون معاها ع اليمين ولو الاسم انجليزي الايقونه تكون معاها علي الشمال".
 * So an icon touches its words, on the side they begin at: the right of Arabic
 * ones, the left of English ones.
 *
 * WhatsApp keeps words beside their icon by aligning them to their END when they
 * read against the interface, and it asks the text of the message which way they
 * read. The name of a contact or of a place is not such a text, nor is a line of
 * WhatsApp's own ("صورة", "ملصق", "تم حذف هذه الرسالة"): those get dir="auto" and
 * count as left to right. So in an English interface an Arabic name is at its
 * start, which is the far side, and in an Arabic one every Arabic word of that
 * sort is at its end, which is the far side again. Measured on WhatsApp's own
 * rows, 30 with an icon, in both languages: 222 to 395px between the two in a
 * line of 442, where 3 are meant.
 *
 * Those words stand at the right in either interface. A caption, a file's name
 * and a question are texts and get dir="rtl"; they stay where WhatsApp puts
 * them, beside the ticks or the sender, and only give up the room they do not
 * use, so that an icon after them is beside them. In an English interface the
 * icon goes after the words and takes their direction with it, because the 3px
 * between the two are a margin at its inline end. An Arabic one has it at the
 * right already. A reply to a status has an icon for that as well, outside the
 * other one, and it stays outside.
 *
 * Who reacted or voted is the same line with a sentence before it, and the icon
 * and the words in quotes. The opening mark is text with no element around it,
 * a flex item no rule can name, so its order is 0 for good; the closing one is
 * at the end of the words, the left of Arabic ones. So the sentence, the words
 * and the icon go in front of the first mark, and the two close round them. With
 * no icon for its kind WhatsApp has both marks right, and leaves nothing to do.
 *
 * :has() is asked of the icons, of which a page has few, never of a row or of any
 * div: see src/privacy.js for what that costs. Each icon is spelled out, and not
 * one :is() for them all, which is tried on every element there is and took more
 * than twice as long.
 */
const LINE = '[data-testid="last-msg-status"]';
const SYMBOL = '[data-testid="chat-msg-symbol"]';
const THUMB = '[data-testid="chat_list_last_msg_media_thumb"]';
const KIND = `:is(${SYMBOL}, ${THUMB})`;
const STATUS = '[aria-hidden="true"]';
const REACTED = 'span:first-child:not([class], [dir])';
const ARABIC = '[dir]:dir(rtl)';
const PREVIEW_ICON = `
${LINE} > [dir="auto"]:dir(rtl):last-child {
  text-align: right !important;
}
${LINE}:dir(ltr) > ${SYMBOL}:has(~ ${ARABIC}:last-child),
${LINE}:dir(ltr) > ${THUMB}:has(~ ${ARABIC}:last-child) {
  order: 1 !important;
  direction: rtl !important;
}
${LINE}:dir(ltr) > ${STATUS}:not(${REACTED} ~ *):has(~ ${ARABIC}:last-child) {
  order: 2 !important;
  direction: rtl !important;
}
${LINE}:dir(ltr) > :is(${KIND}, ${STATUS}) ~ [dir="rtl"]:last-child,
${LINE}:dir(ltr) > ${REACTED} ~ ${KIND} ~ ${ARABIC}:last-child {
  flex-grow: 0 !important;
  width: auto !important;
}
${LINE}:dir(ltr) > ${REACTED},
${LINE}:dir(ltr) > ${REACTED} + span {
  order: -4 !important;
}
${LINE}:dir(ltr) > ${REACTED} ~ ${KIND} ~ ${ARABIC}:last-child {
  order: -3 !important;
}
${LINE}:dir(ltr) > ${REACTED} ~ ${SYMBOL}:has(~ ${ARABIC}:last-child),
${LINE}:dir(ltr) > ${REACTED} ~ ${THUMB}:has(~ ${ARABIC}:last-child) {
  order: -2 !important;
}
${LINE}:dir(ltr) > ${REACTED} ~ ${STATUS}:has(+ ${KIND} ~ ${ARABIC}:last-child) {
  order: -1 !important;
  direction: rtl !important;
}`;

/*
 * The same icon in a quoted message, above a reply and over the composer. There
 * the icon and the words are one line of text, and it runs the way the box
 * around them says: dir="rtl" for an Arabic caption, which has its icon at the
 * right, and nothing at all for a name, which had it at the left. So the box of
 * an Arabic name runs from the right too, and a place's second line comes under
 * its first.
 *
 * That box is a button in a conversation and a plain div over the composer, and
 * each is asked for by what it is. One rule for any div is simpler and takes
 * 1.9ms of a 60ms recalculation, against 0.2 for the two (25,000 elements).
 */
const QUOTED_NAME = `:not([dir]):has(> ${SYMBOL} + .quoted-mention[dir="auto"]:dir(rtl))`;
const QUOTE_ICON = `
[data-testid="quoted-message"] [role="button"]${QUOTED_NAME},
footer [data-testid="quoted-message"] div${QUOTED_NAME} {
  direction: rtl !important;
}`;

/*
 * And in the banner of a pinned message, a flex row again: the sender in a
 * group, the icon, the words, and a small picture at the far end for a photo.
 * An Arabic name was 625px away from its icon in a banner of 774. An Arabic
 * caption was 31px away, because the words end in 28px of room for the menu that
 * comes up at the end of the banner, and Arabic words end where their icon is.
 * So the icon goes to the right of the words, and the room to the side the menu
 * is on, for words with no icon as well: Arabic ones began 28px further in than
 * English ones.
 *
 * A channel's banner keeps that room on the row, the only one of the two rows
 * with a data-testid, and there it is right. A dozen other banners are drawn in
 * the same box, and none of them gives its words a direction.
 */
const PINNED = '[data-testid="conversation-subheader"]';
const PINNED_ICON = `
${PINNED}:dir(ltr) ${SYMBOL} + ${ARABIC} {
  order: 1 !important;
  flex-grow: 0 !important;
  width: auto !important;
  padding: 0 !important;
}
${PINNED}:dir(ltr) ${SYMBOL}:has(+ ${ARABIC}) {
  order: 2 !important;
  direction: rtl !important;
  margin-right: auto !important;
}
${PINNED}:dir(ltr) ${SYMBOL} + ${ARABIC} + div {
  order: 3 !important;
}
${PINNED}:dir(ltr) :not([data-testid]) > ${SYMBOL}:has(+ ${ARABIC}),
${PINNED}:dir(ltr) :not([data-testid]) > [dir="rtl"] {
  padding-left: 0 !important;
  padding-right: 28px !important;
}
${PINNED}:dir(rtl) ${SYMBOL} + ${ARABIC} {
  text-align: right !important;
}
${PINNED}:dir(rtl) :not([data-testid]) > [dir="ltr"],
${PINNED}:dir(rtl) :not([data-testid]) > ${SYMBOL} + [dir]:dir(ltr) {
  padding-right: 0 !important;
  padding-left: 28px !important;
}`;

/*
 * And the name on a card in the conversation: of a contact, of several, of a
 * file, of an event. The picture is where the card begins and the name went by
 * its own words, so an Arabic one was at the far side of the card in an English
 * interface; a file's is at the END of its words, so there it was an Arabic
 * interface that parted the two. Each goes to the interface's side, as the
 * names in a list do. An event's can take two lines, and those keep the side
 * they read from: it is the box round them that shrinks and moves over.
 */
const CARD_NAME = `
[data-testid="vcard-msg"] .selectable-text[dir="auto"],
[data-testid="msg-container"] [role="button"][title] > div + div > div[dir="auto"],
[data-testid="document-thumb-details"] span[dir="auto"] {
  text-align: -webkit-match-parent !important;
}
[data-testid="event-creation-msg"] button .selectable-text[dir="auto"],
[data-testid="sharable_event_invite_icon"] + div > .selectable-text[dir="auto"] {
  width: fit-content !important;
}`;

/*
 * How narrow a bubble is allowed to get, and why a received one needed telling.
 *
 * The clock is on a line of its own here -- that is what `display: block` in
 * MESSAGE_BIDI does, and it is what keeps the clock off the last line of an
 * Arabic message. What it costs is the width WhatsApp used to get for free: a
 * bubble is shrink-to-fit, so with the words and the clock on ONE line its
 * width was the sum of the two, and with them on two lines it is the wider of
 * them. A three-letter message collapsed to the width of "2:21 AM" and came out
 * a tall little column with a word above a time -- "الشكل المقرف دا".
 *
 * A SENT bubble never looked like that, and the reason is the ticks. Measured
 * side by side on the same conversation, the invisible span that reserves room
 * for the clock is 46.8px on a received message and 68.1px on a sent one -- the
 * 21.3px difference is the pair of check marks -- so the same three letters made
 * a 62.8px bubble one way round and an 84.1px bubble the other. The owner
 * pointed at the sent one: "شوف في المرسله حلوه ازاي مع انها قصيره".
 *
 * So that is the floor, and it is stated as the number the ticks come to rather
 * than picked by eye: 4.9em at the 14px a message is drawn in is 68.6px, half a
 * pixel over the widest of the two spacers. Every short bubble in a conversation
 * is then the same size whichever side it sits on -- 85.6px measured, received
 * and sent -- and nothing longer moves, because a floor only ever raises a
 * bubble that is under it: a 129.1px sent bubble was 129.1px after. Wider was
 * tried and rejected the same night: at 9em the shape is roomier and no longer
 * WhatsApp's -- "لا يسطا متوسعهاش اوي كده".
 *
 * `em` rather than px because the whole page is sized from the root font, which
 * this client sets: a floor in pixels would be a different floor at every size.
 * It goes on the message body's own box rather than on the bubble -- a bubble
 * holds pictures, voice notes and stickers, all of which are wider than this and
 * none of which should be told a width by a rule about text -- and
 * `[data-pre-plain-text]` is what marks that box as a text message: it is the
 * "[2:21 AM, 9/6/2026] Mega: " prefix WhatsApp puts there for a copy. Scoped to
 * `#main` so it reaches the conversation and not the drawers beside it, where
 * the same class appears in a box that is 30% of the window wide.
 */
const BUBBLE_MIN = `
#main div.copyable-text[data-pre-plain-text] {
  min-width: 4.9em !important;
}`;

/*
 * WhatsApp's conversation is much heavier than the chat list: every wheel tick
 * can expose message bubbles, media previews, reactions and their shadows. That
 * one viewport is put on a compositor layer of its own -- `will-change` is the
 * scroll-position hint, and the flat 3D transform is what actually promotes it
 * on the Linux builds that otherwise leave a nested overflow viewport on the
 * main-thread paint path. A page-wide transform would make the chat list and
 * everything else pay the same cost, so it is scoped to the scroller.
 *
 * Which element that is has to be checked against the live page, not guessed.
 * This build marks it `data-testid`, not `data-tab` -- the data-tab values are
 * bare numbers -- and it is the messages list itself that scrolls, not the panel
 * body around it. A rule aimed at the wrong one does not fail, it silently
 * applies to nothing:
 *
 *   WHATSAPP_DEBUG_EVAL=/tmp/e.js, then
 *   getComputedStyle(document.querySelector('#main [data-testid="conversation-panel-messages"]')).willChange
 *
 * has to answer "scroll-position" and not "auto". Both spellings are matched so
 * that the day WhatsApp renames the marker, the rule degrades to the one that
 * still hits rather than to none.
 *
 * There are deliberately no ::-webkit-scrollbar rules here. A custom scrollbar
 * is painted on the main thread, and these were applied to every scroller on the
 * page.
 */
const CONVERSATION_SCROLL = `
#main [data-testid="conversation-panel-messages"],
#main [data-tab="conversation-panel-messages"] {
  will-change: scroll-position;
  transform: translate3d(0, 0, 0);
  backface-visibility: hidden;
}`;

/*
 * A placeholder avatar that is drawn bigger than the hole it is drawn in.
 *
 * WhatsApp gives every one of these icons the presentational attributes
 * `width="212" height="212"` and relies on a stylesheet to size it down. For the
 * `-refreshed` icons that stylesheet exists; for the plain `default-group` the
 * group-invite dialog uses, it does not -- measured on the live page, side by
 * side in one report: `default-group-refreshed` came out 31x31 in its 31x31 box,
 * and `default-group` came out 212x212 in a 104x104 box whose overflow is
 * hidden. So a fifth of the icon is drawn and the rest is cut away, which is a
 * group avatar as an off-centre grey blob -- and it is WhatsApp's own, not this
 * client's: nothing here has ever styled an svg.
 *
 * The rule is `max-` and not `width`, deliberately. It can only ever shrink an
 * icon that does not fit, so every icon that WhatsApp does size correctly is
 * left exactly as it was -- verified across the six on that page, wordmark and
 * lock and key included, all unchanged to the pixel. The viewBox and
 * `preserveAspectRatio="xMidYMid meet"` that come with each icon are what put
 * the shrunk one back in the middle, in shape.
 */
const ICON_FIT = `
span[data-icon] > svg {
  max-width: 100%;
  max-height: 100%;
}`;

/*
 * The rail, the same in every account.
 *
 * Switching accounts moved everything under Calls down by 4px and back up
 * again. Measured on the live rail: the column is a flex box with `gap: 4px`,
 * and in one account of three WhatsApp mounts an empty
 * `<div data-testid="navbar-calls-nux-anchor">` straight after Calls -- the
 * spot its "calls are here" hint is pinned to, drawn or not. It is nought
 * pixels tall, but it is still a flex item, so it brings a gap of its own:
 * Status at 102 in that account and at 98 in the others, and Channels,
 * Communities, Meta AI and the accounts under them all 4px lower with it.
 *
 * A margin as wide as the gap, taken back, and nothing else. The anchor stays
 * in the column where WhatsApp put it -- on Calls' bottom edge, which is where
 * its hint wants to point -- and only the extra gap goes. Not `display:
 * contents` or `position: absolute`: the first leaves the anchor no box to
 * measure, which puts the hint in the corner of the window the day it is
 * shown, and the second moves the anchor to the top of the column. Any
 * `-nux-anchor` and not just this one, because the next hint is the same
 * empty div under another name, and `:empty` so that an anchor that ever
 * holds something keeps its room.
 */
const RAIL_ANCHOR = `
[data-testid="navbar-primary-section"] > div > [data-testid$="-nux-anchor"]:empty {
  margin-block-start: -4px !important;
}`;

/* Posing the columns 8px below their final position adds scroll range.
   Even overflow:hidden allows focus() to scroll the whole client, including
   the rail. Clip it and preserve the previous flex minimum explicitly. */
const SCREEN_CLIP = `
[data-wa-screen] {
  overflow: clip !important;
  min-height: 0 !important;
}`;

/*
 * The right-hand drawer -- Message info, contact info, in-chat search -- and
 * why opening one stutters.
 *
 * Measured on the live page: its entrance is
 *
 *   @keyframes x1h4ohyg-B { 0% { flex-basis: 0%; } 100% { flex-basis: 30%; } }
 *
 * run for 0.2s on the drawer itself, which is a flex item beside the
 * conversation. flex-basis is a LAYOUT property, so every frame of that
 * animation re-lays out the whole app: the conversation narrows a few pixels,
 * every bubble in it re-wraps, and the drawer's own contents are laid out again
 * on top. Frame intervals through the open, sampled with requestAnimationFrame:
 * 12, 30, 42, 54, 66ms where the rest of the session runs at one frame. It is
 * WhatsApp's own doing and not this client's -- the same numbers came back with
 * the user stylesheet removed altogether, which is the first thing that was
 * checked.
 *
 * So the animation is made instant here -- the width is taken in one layout --
 * and the motion is put back in the page, on the compositor, by
 * `slideTheDrawer` in src/page/inject.js. The duration and NOT `animation:
 * none`: the keyframes are filled `forwards` and END at the width, so cancelling
 * them mounts the drawer nought pixels wide and Message info stops opening at
 * all. That shipped once.
 *
 * The motion cannot live here either, and that is worth writing down. The panel
 * is NOT unmounted when the drawer closes -- measured: it stays in the DOM at
 * flex-basis 0% -- so a CSS animation of ours on it or on its child plays once,
 * at mount, and every open after the first is a snap with no motion. Overriding
 * `animation-name` to point WhatsApp's own trigger at our keyframes has the same
 * fault for the same reason: the name then never changes, so nothing ever
 * re-starts. What DOES happen on every open is WhatsApp starting its animation
 * again -- two opens, two `animationstart` events -- and that is an event a
 * listener can hang a Web Animations slide on, which is what inject.js does.
 */
const DRAWER_MOTION = `
#app [data-testid="drawer-right"] {
  animation-duration: 1ms !important;
  animation-delay: 0s !important;
}`;

/*
 * The reply bar over the composer: the moment it arrives, and the layout
 * animation it arrives by.
 *
 * Clicking Reply mounts [data-testid="popup_panel"] into a footer with the
 * quoted message inside it. Two things are wanted from CSS here, and the
 * second is the reason the bar came up with a lag in it.
 *
 * The first is the moment. The caret belongs in the composer under the bar --
 * it arrives from a menu that has just taken the focus away with it -- and
 * src/page/inject.js also hangs the bar's own motion on this event. A
 * one-millisecond animation that changes nothing raises `animationstart` on
 * every mount, in every chat, group and community, with no observer walking
 * the page to find the panel.
 *
 * It is the drawer's case turned round, which is the only reason a mount event
 * works here at all. That panel is never unmounted, so an animation of ours on
 * it would play once and never again; this one is removed from the DOM every
 * time the bar is dismissed, and a fresh element gets a fresh animation.
 *
 * The second is the two properties under it, and they are pinned.
 *
 * MEASURED on the live page 2026-11-01, the panel's style attribute read on
 * every mutation through an open:
 *
 *   max-height: 0px -> 0.62 -> 10.7 -> 12.8 -> 15.2 -> 17.5 -> 20.2 -> ...
 *   transform:  translateY(24px) -> 23.93 -> 22.71 -> 22.46 -> 22.18 -> ...
 *
 * written INLINE, frame after frame, for about 190ms. Fractional values
 * written by hand like that are a script tween -- WhatsApp calls
 * `Element.prototype.animate` on this panel not once, checked with the
 * prototype wrapped and every call on anything in the footer logged.
 *
 * `max-height` is a LAYOUT property, so each of those writes lays out the
 * footer and the conversation above it again. Sampled in the same run: the
 * panel grew 1, 4, 8, 13, 20, 27, 37, 48, 61, 75, 90, 91px while the
 * conversation's scroller went 853 -> 762 and its scrollTop 3609 -> 3700, and
 * the frames those twelve took were 5, 11, 26, 8, 20, 19, 13, 12, 19, 16, 13
 * and 18ms against a display that draws one every 6.
 *
 * So the tween is made to change nothing. A user-origin !important
 * declaration outranks the inline one WhatsApp writes, without touching the
 * style attribute React owns -- the same trick the wallpaper above uses --
 * and every write then lands on a property that is already decided. The bar
 * takes its height in ONE layout, and inject.js puts the motion back on the
 * compositor, where the card slides up from behind the composer and the
 * messages ride with it.
 *
 * 200px and not `none`: that is the ceiling WhatsApp's own tween runs to
 * (measured at rest: max-height 199.4px against a panel 91px tall), so a
 * quoted message too tall for the bar is clipped exactly where WhatsApp
 * clips it. The inline `overflow-y: hidden` that comes with it is left alone.
 *
 * `transform` is pinned for a different reason: WhatsApp slides the panel
 * 24px as it grows, and a second mover on a property this client is already
 * animating is the case the compositor refuses. Nothing of ours animates the
 * PANEL -- the card that moves is its parent -- so pinning it here costs no
 * motion at all.
 *
 * And the one state that un-pins it. Dismissing the bar runs the same tween
 * backwards over 292ms -- measured -- and the panel is only unmounted once it
 * reaches nothing. Pinned, it would stand at its full height for all of that,
 * so inject.js answers the tween's FIRST frame instead: it leaves a copy of
 * the card to fall, hands the room back, and marks the panel going. The mark
 * is what takes the real bar out of the footer in one layout, in the frame
 * its copy takes over, rather than a third of a second later.
 */
const PANEL_MOUNT = `
footer [data-testid="popup_panel"] {
  animation: whatsapp-desktop-panel 1ms !important;
  max-height: 200px !important;
  transform: none !important;
}
footer [data-testid="popup_panel"][data-wa-reply-bar="going"] {
  max-height: 0px !important;
}
@keyframes whatsapp-desktop-panel { from { opacity: 1; } to { opacity: 1; } }`;

/* The panels behind the nav rail and in You are revealed by navigation.js, on
 * the compositor, and nothing in this sheet may hold their opacity or their
 * transform. It did: an !important `opacity: 1; transform: none` on each panel
 * and a keyframe slide on the same chain. An animation cannot beat an
 * !important declaration, so the slide drew nothing, and Chromium will not
 * hand an animation of an !important property to the compositor -- measured
 * in a trace, "AffectsImportantProperty" on every panel, every time: 160ms of
 * main-thread animation per tab change and per settings page, drawing nothing,
 * stalling whatever else was moving.
 *
 * What the sheet still does: the retiring panel is hidden on the spot, so two
 * sections never overlap; and the surface goes on the CONTAINER while a panel
 * is up, so the chat list underneath cannot show through one that is fading
 * in. On the panel itself that colour would fade with it.
 *
 * Two more states come from a section's first visit, when WhatsApp mounts a
 * stand-in before the section's code is ready (navigation.js says when):
 * "waiting" keeps its loading drawer out of sight for a moment, and "pending"
 * does the same while holding the surface, so moving from one section to
 * another never shows the chat list in between. */
const SETTINGS_PANEL = `
[data-wa-navigation-panel="inactive"],
[data-wa-navigation-panel="waiting"],
[data-wa-navigation-panel="pending"] {
  visibility: hidden !important;
  pointer-events: none !important;
}
[data-testid="drawer-left"] > div > span:has(> :is([data-wa-navigation-panel="active"], [data-wa-navigation-panel="pending"])),
[data-testid="drawer-middle"] > div > span:has(> :is([data-wa-navigation-panel="active"], [data-wa-navigation-panel="pending"])) {
  background-color: var(--WDS-surface-default, var(--background-default));
}
@media (prefers-reduced-motion: no-preference) {
  [data-testid="media-hub-modal"] {
    animation: whatsapp-desktop-media 160ms cubic-bezier(0.2, 0.8, 0.2, 1) !important;
  }
}
@keyframes whatsapp-desktop-media {
  from { transform: translate3d(0, 12px, 0); }
  to { transform: none; }
}`;

/*
 * The label that comes up beside the nav rail -- "You", "Chats", "Status".
 *
 * It pops. There is no motion on it at all: WhatsApp declares `transition:
 * opacity` on the box and then mounts it already opaque, so the transition has
 * no starting value to run from and the label simply appears, which is what
 * "بتفتح بتعليقه" describes.
 *
 * Same reasoning as the settings panel above -- the tooltip is built on hover
 * and taken out again on leave (measured: 11 elements added to the page when
 * the pointer arrives, and gone when it goes), so every appearance is a fresh
 * element and a plain CSS animation runs every time.
 *
 * `[role="tooltip"]` rather than the class WhatsApp draws it with. The class is
 * generated -- `.xpip370` today -- and the role is in the HTML specification
 * and on the element already. One attribute selector, matching the one tooltip
 * that is up at a time.
 *
 * The transform is scale and not a slide: the box is positioned by a popper
 * that writes its own `transform: translate(...)` on the WRAPPER, and this
 * animates the tooltip INSIDE that wrapper, so the two compose instead of
 * fighting. A slide here would have to know which side of the rail the label
 * came out on; growing from 94% does not.
 */
const TOOLTIP = `
@media (prefers-reduced-motion: no-preference) {
  [role="tooltip"] {
    animation: whatsapp-desktop-tooltip 120ms cubic-bezier(0.16, 1, 0.3, 1) !important;
  }
}
@keyframes whatsapp-desktop-tooltip {
  from { opacity: 0; transform: scale(0.94); }
  to { opacity: 1; transform: none; }
}`;

/*
 * The chat list as cards, which is one declaration because WhatsApp has already
 * done the work.
 *
 * Measured on the live list: every row is a [role="row"] 76px tall holding a
 * [role="gridcell"], and inside that a div 484x72 that ALREADY has
 * `border-radius: 12px`. The gap is there too -- 76 against 72. What there is
 * not is any contrast: that rounded box is painted
 *
 *   .x1280gxy { background-color: var(--WDS-surface-default); }
 *
 * and #pane-side behind it is painted from the very same token, so the card is
 * drawn every time and is invisible every time. So this does not build a card.
 * It paints the one WhatsApp draws with the surface one step up, and the
 * rounding, the width and the gap are all WhatsApp's own -- which is why
 * nothing here touches a margin, a radius or a height, and why the list goes on
 * scrolling exactly as it did.
 *
 * `--WDS-surface-elevated-default` and not a colour: on a palette that is the
 * palette's card (src/themes.js writes it), and with no palette it is
 * WhatsApp's own #1D1F1F in dark and its own light grey in light. One switch,
 * right in every theme, with nothing to keep in step.
 *
 * AND IT IS ONLY IN THE SHEET WHEN THE SWITCH IS ON, which is the one thing
 * about this rule that is not cosmetic. The rightmost compound is a bare `div`,
 * so Chromium -- which matches right to left -- starts this at every div on the
 * page and rules it out on the next step, where the parent must also be a div
 * under a [role="gridcell"]. That is cheap but it is not nothing, and it is
 * being paid on the one list in this client that redraws constantly. The
 * privacy sheet next door is the same lesson learnt the expensive way (see
 * src/privacy.js): a rule for a feature that is switched off should not be in
 * the page at all. The sheet is rebuilt when the switch moves, so it is not.
 *
 * There is no selector that would let this be unconditional, which is worth
 * writing down so nobody goes looking: the card carries no attribute of its own
 * and its classes are generated -- x1280gxy is "has a surface-default
 * background", and #pane-side itself wears it.
 *
 * AND IT IS ALSO HUNG OFF AN ATTRIBUTE, which is belt as well as braces and is
 * not redundant. Leaving it out of the sheet is what keeps it off a page that
 * was loaded with the switch off; the attribute is what takes it off a page
 * where the switch has just been MOVED. Those are two different moments,
 * because a sheet inserted at user origin cannot be taken out of the page
 * again -- measured, and written down at the foot of this file. Without the
 * attribute, turning the cards off left them on until the next restart, which
 * is exactly what was reported, and it is the same fault that left a palette
 * on after Default. See the note in src/themes.js.
 *
 * AND THE CARD MUST STILL SAY WHICH CHAT IS OPEN, which the first version of
 * this rule took away. WhatsApp shows the open chat, and the one under the
 * pointer, by swapping that same box's background to
 * --WDS-components-active-list-row (read off its sheet: `.x1fe8iih` for the
 * open row, `.xs723ss:hover` for the pointer). An `!important` background
 * beats both, so with the cards on every row looked the same and the open chat
 * could not be found in the list. That was reported against 1.10.10.
 *
 * So the state is laid ON TOP of the card rather than in place of it: a
 * gradient of one colour in background-image, the way WhatsApp itself lays
 * --WDS-surface-highlight over a surface (`.x7qietp:hover`). The card keeps its
 * colour and the open chat wears the same active-row colour it wears with the
 * cards off, so turning them on changes the shape of the list and nothing
 * about how the open chat is shown.
 *
 * There was a ring in the accent around the open card as well, for one
 * release, on the reasoning that one surface of lift is too quiet on OLED
 * black. The owner found the green rectangle louder than it was useful and
 * asked for the open chat to look as it does without the cards, so it is gone.
 *
 * WhatsApp can keep aria-selected on the row after closing the chat. Require
 * #main as well, just like openRow() in src/page/inject.js. The selection mark
 * can be on the row itself or on one of its descendants.
 *
 * Only the gridcell directly under the row holds the card. A nested gridcell
 * can hold the chat name, and styling it too draws a second highlight around
 * the name.
 *
 * AND THE LIST KEEPS ITS CARDS WHILE CHATS ARE BEING PICKED. "Add to list" on
 * a business account, and "Select chats", turn the row's cell into a button
 * with a checkbox column beside the card: row > button > [aria-selected] > the
 * same box, now padded 55px for the checkbox (measured 2026-12-13). The rule
 * above stopped at the button, so every card went black for as long as chats
 * were being picked and came back when they were not. The checkbox column is
 * also a div two levels under the button, which is why this names the
 * [aria-selected] wrapper and not "any div": a card drawn behind the checkbox
 * would be a second card. WhatsApp lifts that column over the card itself
 * (z-index 1000), so the box stays visible on it.
 */
const CARDS_MARK = 'data-wa-cards';

const ROW = '#pane-side [role="row"]';
const CARD = '> [role="gridcell"] > div > div';
const PICKING_CARD = '> [role="button"] > [aria-selected] > div';
const OPEN_ROW = `${ROW}:is([aria-selected="true"], :has([aria-selected="true"]))`;
/* Each rule, for the card as it is and as it is while chats are picked. */
const cardsOf = row => `${row} ${CARD},\n${row} ${PICKING_CARD}`;

const CHAT_CARDS = `
${cardsOf(`:root[${CARDS_MARK}] ${ROW}`)} {
  background-color: var(--WDS-surface-elevated-default) !important;
}
${cardsOf(`:root[${CARDS_MARK}] ${ROW}:hover`)} {
  background-image: linear-gradient(var(--WDS-surface-highlight), var(--WDS-surface-highlight)) !important;
}
${cardsOf(`:root[${CARDS_MARK}]:has(#main) ${OPEN_ROW}`)} {
  background-image: linear-gradient(var(--WDS-components-active-list-row), var(--WDS-components-active-list-row)) !important;
}`;

/*
 * Aliasing, which is how the desktop font is imposed now.
 *
 * Three mechanisms were measured against each other on a live session:
 *
 *   `* { font-family: X !important }` at user origin works, and costs 212ms of
 *   blocked main thread over the same 2100px of scrolling that costs 82ms
 *   without it -- every element of every recycled row has its font resolved
 *   against a rule that matches everything.
 *
 *   fontconfig substitution costs nothing per element, and Chromium only half
 *   honours it. Measured by rendering: an unknown family and the generic both
 *   came out in the desktop font, so the `sans-serif` alias is respected -- and
 *   "Roboto Variable", which WhatsApp asks for by name and which is installed
 *   here, came out as Roboto. Skia takes the explicitly named font it can find
 *   and does not apply the pattern edit.
 *
 *   `@font-face { font-family: <what the page asks for>; src: local(<the
 *   desktop font>) }` costs nothing per element -- there is no selector to
 *   match -- and it is honoured: measured identical to asking for the desktop
 *   font directly. So that is what ships.
 *
 * The families come from the page rather than from a list here, because the
 * stack changes: WhatsApp currently leads with "Roboto Variable", which no list
 * written before it existed would have covered.
 */
const GENERIC = new Set([
  'sans-serif', 'serif', 'monospace', 'cursive', 'fantasy', 'system-ui',
  'ui-serif', 'ui-sans-serif', 'ui-monospace', 'ui-rounded', 'math', 'emoji',
  'fangsong', 'inherit', 'initial', 'unset', 'revert',
]);

/* Left alone: these are what a script or a symbol the desktop font does not
   cover falls through to, and aliasing them draws blank boxes. */
const KEEP = /emoji|symbol|arabic|hebrew|thai|devanagari|cjk|noto sans (?!$)/i;

/*
 * Two scripts, one family name.
 *
 * "A font for English and a font for Arabic" cannot be a selector: there is no
 * way in CSS to say "the Arabic words in this paragraph", and even if there
 * were, a rule matching text rather than elements is exactly the per-element
 * cost this file exists to avoid. What CAN say it is `unicode-range` -- a
 * descriptor on the @font-face itself, resolved by the font engine per
 * character, for nothing.
 *
 * So each family the page names is given two faces: one with no range, which
 * covers everything, and one whose range is the Arabic blocks. Both match an
 * Arabic character, both have the same weight and style, and CSS breaks that
 * tie by declaration order -- the LAST rule wins. That is why the Arabic face
 * is written second, and why moving it is a bug rather than a tidy-up.
 *
 * The same descriptor is what carries the rest of it. `size-adjust` scales the
 * glyphs and the metrics of one face, so Arabic can be drawn a size up from
 * the Latin beside it in the same line, and `src: local(<the family's bold
 * face>)` is what "bold Arabic" means -- see src/fonts.js, where the face is
 * chosen. A family with no bold face cannot be made bold and the settings
 * window says so rather than offering a switch that does nothing.
 */
const ARABIC_RANGE = [
  'U+060C-06FF',          /* Arabic, from the comma: the Latin punctuation
                             before it is better left with the Latin font */
  'U+0750-077F',          /* Arabic Supplement */
  'U+0870-08FF',          /* Arabic Extended-A and -B */
  'U+FB50-FDFF',          /* Presentation Forms-A */
  'U+FE70-FEFF',          /* Presentation Forms-B */
  'U+10E60-10E7E',        /* Rumi numerals */
  'U+1EE00-1EEFF',        /* Arabic Mathematical Alphabetic Symbols */
].join(', ');

/* The family the client names when it wants its own choice by name -- the two
   scripts under one roof, for the one rule at the foot of this sheet that has
   to name a family rather than redefine one the page already names. */
const UI_FAMILY = 'WhatsApp Desktop';

const local = names => names.map(name => `local("${String(name).replace(/"/g, '')}")`).join(', ');

const face = (family, src, { italic, range, size }) => `@font-face {
  font-family: "${family.replace(/"/g, '')}";
  src: ${local(src)};
  font-weight: 1 1000;
  font-style: ${italic ? 'italic' : 'normal'};${range ? `\n  unicode-range: ${range};` : ''}${size ? `\n  size-adjust: ${size}%;` : ''}
}`;

/* One face per family covering the whole weight range: the chosen font is one
   file, and Chromium synthesises what it has to from it, which is exactly what
   the universal rule this replaced used to do. */
const facesFor = (name, script, range) => [
  face(name, script.normal, { italic: false, range, size: script.size }),
  face(name, script.italic, { italic: true, range, size: script.size }),
];

const fontFaces = (stack, chosen) => {
  if (!chosen || !chosen.latin) return '';

  const wanted = String(stack || '').split(',')
    .map(name => name.trim().replace(/^["']|["']$/g, ''))
    .filter(name => name && !GENERIC.has(name.toLowerCase()) && !KEEP.test(name))
    .filter(name => name.toLowerCase() !== chosen.latin.family.toLowerCase());

  const names = [...new Set(wanted)];
  /* While the fonts are inherited from the desktop this is the sheet it has
     always been: the page's own families, pointed at one file, and nothing
     else. The name of our own is only needed by the rule below it. */
  if (!chosen.inherit) names.push(UI_FAMILY);
  if (!names.length) return '';

  const rules = names.flatMap(name => [
    ...facesFor(name, chosen.latin, ''),
    /* Second, and that is the whole mechanism: same family, same weight, same
       style, and a range that Arabic falls inside -- so for an Arabic
       character the later rule wins, and for every other character it was
       never a candidate. */
    ...(chosen.arabic ? facesFor(name, chosen.arabic, ARABIC_RANGE) : []),
  ]);

  /* And the text the page names no family for at all.
   *
   * fontconfig answers that one -- it is what the `sans-serif` alias in
   * src/fonts.js is for -- but fontconfig is read once, at startup, so a font
   * chosen from Settings would not reach it until the next launch. This rule
   * reaches it now, and it is deliberately NOT !important: a normal
   * declaration at user origin loses to the page's own, so it applies exactly
   * where WhatsApp has said nothing and nowhere else. One element, inherited,
   * with no selector to match per row.
   *
   * The emoji families are named after it because a font chosen for words has
   * no emoji in it, and the generic last because a script neither font covers
   * has to land somewhere. */
  const belt = chosen.inherit ? '' : `
html {
  font-family: "${UI_FAMILY}", "Noto Color Emoji", "Apple Color Emoji", "Segoe UI Emoji", sans-serif;
}`;

  return rules.join('\n') + belt;
};

/*
 * Every rule in this sheet is unconditional now, so nothing has to be written
 * back out to undo it -- which is what the second argument used to be for.
 *
 * It is kept, and it is not dead weight: a sheet inserted at user origin cannot
 * be taken out of the page again (measured -- insertCSS returns a key,
 * removeInsertedCSS resolves for it, and the rules are still applied), so the
 * day a rule here becomes a switch again, "off" has to be a rule that
 * contradicts it by name and this is where the last sheet's options arrive.
 * That was the whole shape of the conversation-text size that lived here until
 * 2026-09-03, when it came out of the settings for good.
 */
const build = ({ fontSize, chatCards }, before) => {
  const rules = [CONVERSATION_SCROLL, DRAWER_MOTION, PANEL_MOUNT, SETTINGS_PANEL, TOOLTIP,
    ARABIC_CLIP, STORY_REPLY, MESSAGE_BIDI, DRAWER_TEXT, PREVIEW_ICON, QUOTE_ICON, PINNED_ICON,
    CARD_NAME, BUBBLE_MIN, ICON_FIT, RAIL_ANCHOR, SCREEN_CLIP];

  /* Switched off is switched OUT, not overridden: see the note on CHAT_CARDS.
     This is also why the sheet still takes what the last one said -- turning
     the cards off has to leave a page with no rule rather than a page carrying
     a rule that undoes one, and that only works because the whole sheet is
     rebuilt and re-inserted rather than patched. */
  if (chatCards) rules.push(CHAT_CARDS);

  /* There is no font rule here any more, and that is the point. Forcing the
     desktop font with `* { font-family: X !important }` at user origin works and
     is expensive: every element of every row WhatsApp recycles down a scrolling
     conversation has its font resolved against a rule that matches everything.
     Measured on a live chat, the same 2100px of scrolling blocked the main
     thread for 212ms with that sheet and 82ms without it, and the worst single
     stall went from 82ms to 139ms. The substitution happens in fontconfig now,
     at font lookup -- see src/fonts.js.

     The scrollbar styling that used to be here is gone for the same reason:
     a `::-webkit-scrollbar` rule takes a scroller off Chromium's composited
     scrollbar path and onto the main thread, which is a cosmetic gain paid for
     in the one place this client could least afford it. */

  if (fontSize) rules.push(`html { font-size: ${fontSize}px !important; }`);

  return rules.join('\n');
};

/*
 * A conversation being closed is drawn going for a moment: src/page/navigation.js
 * puts the #main WhatsApp has just taken out back up where it stood and fades
 * it. It goes back without its id, so that nothing -- this client or WhatsApp --
 * takes it for the chat that is open, and carries CLOSING_MAIN instead.
 *
 * Every rule this client writes against #main has to reach it all the same, or
 * it changes in the frame it starts to go. Measured on the live client with
 * the OLED palette: the theme writes the chat's ground and its
 * bubbles' colours as custom properties on #main, and without them the copy
 * came up WhatsApp's own grey for the 200ms it took to fade, a flash from black
 * to grey and back down. The privacy blur, the bubble rules and the owner's own
 * custom.css are written the same way. So the sheets are read with #main
 * meaning either: same specificity (`:is()` takes its most specific argument),
 * same matches while nothing is closing.
 *
 * Except inside `:has()`, which asks whether a chat is OPEN -- the cards'
 * marked row -- and a chat on its way out is not.
 */
const CLOSING_MAIN = 'data-wa-closing-main';
const alsoClosing = css =>
  String(css || '').replace(/(?<!:has\(\s*)#main(?![\w-])/g, `:is(#main, [${CLOSING_MAIN}])`);

module.exports = { build, stack, fontFaces, alsoClosing, CARDS_MARK, CLOSING_MAIN };
