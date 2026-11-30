/*
 * A link to a WhatsApp chat, and how this client comes to be the thing that
 * opens one.
 *
 * Press "Open app" on api.whatsapp.com and the browser does not open anything
 * itself: it hands the desktop a `whatsapp://send?phone=...` URL and asks who
 * handles that scheme. With nobody registered for it the page falls back to
 * "Continue to WhatsApp Web" and the chat opens in a browser tab, which is the
 * report -- a client is installed and the link still went round it.
 *
 * Two halves answer that. The desktop entry declares
 * `x-scheme-handler/whatsapp`, which is what makes this app an *option*; and
 * `claim()` below asks to be the default, which is what makes it the answer.
 * The second one matters because a browser that has been asked to remember its
 * own choice will have taken the scheme, and a MimeType line does not outrank a
 * choice already written into mimeapps.list.
 *
 * What arrives is a command line, not an event: xdg-open runs
 * `whatsapp-desktop whatsapp://send?phone=...`, and because this app holds a
 * single-instance lock the second copy exits and its argv comes back to the
 * first through `second-instance`. Both paths end in `from()`.
 *
 * The shapes accepted are the ones the world actually produces. WhatsApp's own
 * pages emit them; wa.me is what a message body turns into.
 *
 *   whatsapp://send?phone=20…&text=hi     the scheme handler, from any browser
 *   https://api.whatsapp.com/send?phone=  the "Chat on WhatsApp with …" page
 *   https://wa.me/20…?text=hi             the short link people share
 *   https://web.whatsapp.com/send?phone=  WhatsApp Web's own
 *
 *   whatsapp://chat/?code=<code>          "Open app" on a group invite page
 *   https://chat.whatsapp.com/<code>      the invite link people share
 *   https://web.whatsapp.com/accept?code= "Continue to WhatsApp Web" on that page
 *
 *   whatsapp://catalog/20…                "Open app" on a business's catalogue page
 *   https://wa.me/c/20…                   the catalogue link a business shares
 *   https://web.whatsapp.com/catalog/20…  "Continue to WhatsApp Web" on that page
 *   https://www.whatsapp.com/catalog/20…  the page wa.me/c/ redirects a browser to
 *
 *   whatsapp://product/<id>/20…           and one product in that catalogue,
 *   https://wa.me/p/<id>/20…              in each of the same four shapes
 *   https://web.whatsapp.com/product/<id>/20…
 *   https://www.whatsapp.com/product/<id>/20…
 *
 *   whatsapp://channel/<code>             "Open app" on a channel's page
 *   https://whatsapp.com/channel/<code>   the channel link people share, also
 *                                         on www. and wa.me, and with a post's
 *                                         number after the code
 *   https://web.whatsapp.com/accept?channel_invite_code=<code>
 *                                         "Continue to WhatsApp Web" on that page
 *
 * A channel link brought the window up on whatever it was showing (issue #27):
 * none of these shapes was known here. They are the ones WhatsApp's own
 * channel parser takes (WAWebNewsletterApiParse, read off the live page), and
 * the page opens them the way WhatsApp does -- see openChannel in
 * src/page/inject.js.
 *
 * A catalogue link used to be read as a chat link, or not read at all. "Open
 * app" on wa.me/c/ hands the desktop `whatsapp://catalog/<number>`, a verb this
 * file did not know, so the window came up and nothing opened -- while the same
 * link through "Continue to WhatsApp Web" opened the chat and the catalogue
 * beside it. That is the report. And wa.me/c/<number> clicked inside a chat
 * opened the chat without the catalogue, and wa.me/p/<id>/<number> opened a
 * chat with a number made of the product id and the phone number run together.
 * The shapes above are the ones WhatsApp's own parser accepts (parseAPICmd in
 * WAWebApiParse, asked on the live page), plus www.whatsapp.com, which is where
 * a browser lands and so what an owner copies out of its address bar.
 *
 * A group invite used to be left to the browser on the reasoning that joining a
 * group is a decision and belongs on a page that spells out which group. That
 * reasoning was right and the conclusion stopped being: the moment this client
 * took the scheme, the browser's only way to act on "Open app" was to hand the
 * link back here, and here it went nowhere -- second-instance found no chat in
 * the argv and fell through to raising the window. So the invite arrived, the
 * window jumped to the current workspace, and nothing opened. That is the report
 * (issue: "it was impossible to join the group without WhatsApp Web").
 *
 * The dialog that spells out which group is one this client can show, and show
 * without going anywhere: the page puts up WhatsApp's own join dialog over the
 * chat list -- group photo, name, when it was created, who is already in it,
 * Cancel and Join group -- with the URL untouched. Nothing is joined without the
 * button being pressed. See openInvite in src/page/inject.js.
 */
'use strict';

const SCHEME = 'whatsapp';

/* A phone number as WhatsApp addresses one: digits, no punctuation, country
   code included. Shorter than five is not a number anybody chats with -- it is
   a truncated link -- and longer than the E.164 maximum is not one either. */
const digitsOf = value => {
  const digits = String(value || '').replace(/\D+/g, '');
  return digits.length >= 5 && digits.length <= 20 ? digits : '';
};

/* A group invite code: the base64url alphabet, and WhatsApp has issued 22
   characters of it for years. The range is wider than 22 so that a length
   WhatsApp changes does not send the owner back to a browser, and narrow enough
   that a path which is not a code -- `/`, `/download`, a stray slug -- answers
   empty and is left alone. */
const inviteOf = value => {
  const code = String(value || '').trim();
  return /^[A-Za-z0-9_-]{6,64}$/.test(code) ? code : '';
};

/* A product's id in a business's catalogue: digits, sixteen of them on every
   one seen. The range is wide for the same reason the invite's is. */
const productOf = value => {
  const id = String(value || '').trim();
  return /^\d{1,32}$/.test(id) ? id : '';
};

/* The business a catalogue link names, which is a path segment of its own.
   Stricter than digitsOf on purpose: a segment with letters in it is not a
   number with punctuation, it is some other link, and picking the digits out
   of it would open a chat with whoever those digits happen to reach. */
const ownerOf = segment => (/^\+?\d+$/.test(segment || '') ? digitsOf(segment) : '');

/* A channel's invite code: the same alphabet WhatsApp's parser allows (\w),
   and never one of the two words that share the path -- /channel/create and
   /channel/directory are pages, not channels. */
const channelOf = value => {
  const code = String(value || '').trim();
  if (!/^\w{6,64}$/.test(code) || /^(?:create|directory)$/i.test(code)) return '';
  return code;
};

/* A post in a channel, by the number the channel gave it. */
const postOf = value => (/^\d{1,12}$/.test(String(value || '')) ? String(value) : '');

/* `{ channel, post }`, or `{ channel }` for the channel itself. */
const channelLink = (code, post) => {
  const channel = channelOf(code);
  if (!channel) return null;
  const at = postOf(post);
  return at ? { channel, post: at } : { channel };
};

/* A path, as the segments between its slashes. */
const segments = pathname => String(pathname || '').split('/').filter(Boolean);

/*
 * A link into a business's catalogue: the whole of it (`{ catalog: number }`)
 * or one product in it (`{ product: id, owner: number }`). The words differ by
 * host -- wa.me says `c/` and `p/`, everything else spells them out -- and the
 * caller says which pair it has. Null when the path is neither, which leaves
 * the caller free to read it as something else.
 */
const shopOf = (parts, catalogWord, productWord) => {
  if (parts.length === 2 && parts[0].toLowerCase() === catalogWord) {
    const owner = ownerOf(parts[1]);
    return owner ? { catalog: owner } : null;
  }
  if (parts.length === 3 && parts[0].toLowerCase() === productWord) {
    const product = productOf(parts[1]);
    const owner = ownerOf(parts[2]);
    return product && owner ? { product, owner } : null;
  }
  return null;
};

/* The verb a whatsapp: URL carries and the path after it. The host is where
   the verb lands: `whatsapp://send?phone=` parses with "send" as the hostname,
   and `whatsapp:send?phone=` -- which some pages emit -- puts it at the head
   of the path instead. */
const verbOf = parsed => {
  const host = parsed.hostname.toLowerCase();
  const parts = segments(parsed.pathname);
  if (host) return { verb: host, parts };
  return { verb: (parts[0] || '').replace(/:/g, '').toLowerCase(), parts: parts.slice(1) };
};

/*
 * A URL, read as one of five things: which chat and what was already typed
 * into it (`{ phone, text }`), which group is being offered (`{ invite }`),
 * which business's catalogue (`{ catalog }`), which product in one
 * (`{ product, owner }`), or which channel (`{ channel }`, with `post` for one
 * post in it).
 *
 * Returns null for everything else, and that null is the whole safety of this
 * file: an unrecognised link is not this client's to interpret, and the caller
 * hands it back to the browser.
 */
const from = url => {
  if (!url || typeof url !== 'string') return null;
  let parsed;
  try { parsed = new URL(url); } catch (e) { return null; }

  const scheme = parsed.protocol.replace(':', '').toLowerCase();
  const host = parsed.hostname.toLowerCase();
  const params = parsed.searchParams;
  const text = params.get('text') || '';

  if (scheme === SCHEME) {
    /* Five verbs are answered; the scheme also carries calls, settings and
       business flows that this client has no way to perform. */
    const { verb, parts } = verbOf(parsed);
    /* "chat" is the invite, and it is the measured name rather than a guessed
       one: the group invite page emits `whatsapp://chat/?code=<code>`, read
       straight out of what chat.whatsapp.com serves. */
    if (verb === 'chat') {
      const invite = inviteOf(params.get('code'));
      return invite ? { invite } : null;
    }
    /* Measured the same way: "Open app" on the page wa.me/c/<number> redirects
       to calls `whatsapp://catalog/<number>`, and WhatsApp's own parser takes
       `whatsapp://product/<id>/<number>` for one item in it. */
    if (verb === 'catalog' || verb === 'product') return shopOf([verb, ...parts], 'catalog', 'product');
    /* And a channel, `whatsapp://channel/<code>`, the deep link WhatsApp's own
       channel parser takes. */
    if (verb === 'channel') return parts.length === 1 ? channelLink(parts[0]) : null;
    if (verb && verb !== 'send') return null;
    const phone = digitsOf(params.get('phone'));
    return phone ? { phone, text } : null;
  }

  if (scheme !== 'http' && scheme !== 'https') return null;

  /* Decoded before anything is picked out of it: a number written with spaces
     arrives as %20, and stripping punctuation from THAT leaves a 20 in the
     middle of the number for every space in it. */
  let path = parsed.pathname;
  try { path = decodeURIComponent(path); } catch (e) { /* leave it as it came */ }
  const parts = segments(path);

  /* A channel, on any of the three hosts WhatsApp's parser counts as its own:
     /channel/<code>, or /channel/<code>/<post> for one post in it. */
  if ((host === 'wa.me' || host === 'www.whatsapp.com' || host === 'whatsapp.com') &&
      parts[0] && parts[0].toLowerCase() === 'channel' && (parts.length === 2 || parts.length === 3)) {
    return channelLink(parts[1], parts[2]);
  }

  if (host === 'wa.me') {
    const shop = shopOf(parts, 'c', 'p');
    if (shop) return shop;
  }

  if (host === 'web.whatsapp.com' || host === 'www.whatsapp.com' || host === 'whatsapp.com') {
    const shop = shopOf(parts, 'catalog', 'product');
    if (shop) return shop;
    /* The rest of www.whatsapp.com is WhatsApp's site -- the FAQ, the blog,
       the download page -- and none of it is this client's to open. */
    if (host !== 'web.whatsapp.com') return null;
  }

  if (host === 'chat.whatsapp.com') {
    /* `/<code>`, and the older `/invite/<code>` that links shared years ago
       still carry. The query on the end -- chat.whatsapp.com hangs `?s=cl&p=a`
       and friends off a shared link -- is not part of it. */
    const path = parsed.pathname.replace(/^\/(?:invite\/)?/, '').replace(/\/+$/, '');
    const invite = inviteOf(path);
    return invite ? { invite } : null;
  }

  if (host === 'web.whatsapp.com' && /^\/accept\/?$/.test(parsed.pathname)) {
    /* The same page answers for a channel, under a parameter of its own. */
    if (params.has('channel_invite_code')) {
      return channelLink(params.get('channel_invite_code'), params.get('message_id'));
    }
    /* Where "Continue to WhatsApp Web" points, which is also where this client
       sends an invite of its own. Recognising it costs nothing and means a
       client already showing the dialog is not asked to load it again. */
    const invite = inviteOf(params.get('code'));
    return invite ? { invite } : null;
  }

  if (host === 'wa.me' || host === 'api.whatsapp.com' || host === 'web.whatsapp.com') {
    /* A number for a path is read only when the path is nothing BUT a number
       the way a person writes one -- digits, spaces, a plus, dashes, brackets.
       wa.me/message/<code> is a short link that only WhatsApp can resolve, and
       wa.me/qr/<code> another; picking the digits out of either opened a chat
       with whoever they happened to reach. Both go to a browser now, which is
       the only thing that can follow them. */
    const loose = parts.join('/');
    const fromPath = /^[+\d\s().-]+$/.test(loose) ? digitsOf(loose) : '';
    const phone = digitsOf(params.get('phone')) || fromPath;
    return phone ? { phone, text } : null;
  }

  return null;
};

/* The first thing on a command line that this file recognises. Electron's own
   switches are on there too, and so is the path to the app in a dev run. */
const inArgv = argv => {
  for (const arg of argv || []) {
    if (typeof arg !== 'string' || arg[0] === '-') continue;
    const link = from(arg);
    if (link) return link;
  }
  return null;
};

/* A whatsapp: URL that this file did not recognise, worth saying out loud
   because there is nowhere to send it. Handing it to the browser is not a
   fallback: this client holds the scheme, so the browser would hand it straight
   back. What it can do is name the verb in the log, so the next report of a link
   that went nowhere says which one on the first read. */
const unhandled = url => {
  if (!url || typeof url !== 'string') return '';
  let parsed;
  try { parsed = new URL(url); } catch (e) { return ''; }
  if (parsed.protocol.replace(':', '').toLowerCase() !== SCHEME) return '';
  return verbOf(parsed).verb || SCHEME;
};

/*
 * Ask to be the app the desktop opens whatsapp: links with.
 *
 * Electron shells out to `xdg-settings set default-url-scheme-handler`, and it
 * takes the desktop file's name from the CHROME_DESKTOP environment variable --
 * which is set for us when the app is launched from its own .desktop file and
 * absent when it is launched from a terminal. So it is filled in here rather
 * than assumed; without it the call fails silently and the scheme stays with
 * whatever holds it.
 *
 * Asked on every start, and only when the answer is currently no. A single
 * "we have registered once" flag would lose the scheme for good the first time
 * a browser took it, and re-registering something already registered is a
 * process that does nothing. `links.claim-scheme = false` in the config file is
 * for the owner who wants their browser to keep it.
 */
const claim = (app, appId, { enabled = true } = {}) => {
  if (!enabled) return 'not asked for';
  if (!process.env.CHROME_DESKTOP) process.env.CHROME_DESKTOP = `${appId}.desktop`;
  try {
    if (app.isDefaultProtocolClient(SCHEME)) return 'already ours';
    return app.setAsDefaultProtocolClient(SCHEME) ? 'claimed' : 'refused';
  } catch (e) {
    return `could not ask (${e.message})`;
  }
};

module.exports = { SCHEME, from, inArgv, unhandled, claim, digitsOf, inviteOf, productOf, channelOf };
