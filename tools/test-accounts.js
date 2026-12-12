/*
 * The accounts: what is written down about them, what a banner from each one
 * is called, and what the rail draws from what the app says.
 *
 * No Electron, no account and no profile: the registry is pointed at a file in
 * a directory of its own, which this removes again. That is deliberate. A test
 * of pull request #4's account manager once wrote to the developer's real
 * ~/.config/whatsapp-desktop, and nothing here may touch the profile the client
 * runs on.
 */
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { Accounts, MAIN, LIMIT, partitionOf, tagged, untagged, clean } = require('../src/accounts.js');
const { model, frameOf } = require('../src/page/accounts.js');

let failures = 0;
const check = (label, got, want) => {
  if (JSON.stringify(got) === JSON.stringify(want)) { console.log('  ok   ' + label); return; }
  failures++;
  console.log('  FAIL ' + label + '\n         got  ' + JSON.stringify(got) +
              '\n         want ' + JSON.stringify(want));
};

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wa-accounts-'));
const file = path.join(dir, 'accounts.json');
const quiet = console.warn;
console.warn = () => {};

try {
  /* ------------------------------------------------------- one account */

  let accounts = new Accounts(file);
  check('a profile with no file has the first account and nothing else',
        accounts.all().map(one => one.id), [MAIN]);
  check('and the first account is the one on screen', accounts.active, MAIN);
  check('the first account is the default session, not a partition', partitionOf(MAIN), null);
  accounts.report(MAIN, { phone: '201000000001', name: 'Me', picture: '' });
  check('a client with one account writes nothing', fs.existsSync(file), false);
  check('the first account cannot be removed', accounts.remove(MAIN), false);

  /* ------------------------------------------------------ two and more */

  const second = accounts.add();
  check('an added account gets an id of its own', /^[0-9a-f]{16}$/.test(second.id), true);
  check('and a partition of its own', partitionOf(second.id), 'persist:account-' + second.id);
  check('a second account is written down', fs.existsSync(file), true);
  check('and the file is the owner\'s alone', fs.statSync(file).mode & 0o777, 0o600);
  check('an account nobody has scanned is not linked', accounts.linked(second.id), false);

  check('a page says which number it is', accounts.report(second.id, { phone: '201000000002', name: 'Work' }), true);
  check('and saying it again changes nothing', accounts.report(second.id, { phone: '201000000002', name: 'Work' }), false);
  check('a page that signed out keeps its number in the rail',
        (accounts.report(second.id, { phone: '' }), accounts.get(second.id).phone), '201000000002');
  check('a picture that is not a small image is refused',
        (accounts.report(second.id, { picture: 'javascript:alert(1)' }), accounts.get(second.id).picture), '');
  const picture = 'data:image/jpeg;base64,' + Buffer.from('jpeg').toString('base64');
  check('a thumbnail is kept', (accounts.report(second.id, { picture }), accounts.get(second.id).picture), picture);

  check('an account is called by its name', accounts.labelOf(second.id), 'Work');
  check('and titled with the number under it', accounts.titleOf(second.id), 'Work\n+201000000002');
  check('another account on the same number is found', accounts.holder('201000000002', 'someone').id, second.id);
  check('but not the account asking', accounts.holder('201000000002', second.id), null);
  check('a banner from the account on screen does not say which account',
        accounts.bannerLabel(second.id, second.id), '');
  check('a banner from an account behind it does',
        accounts.bannerLabel(second.id, MAIN), 'Work');
  check('and neither does a client with one account',
        new Accounts(path.join(dir, 'none.json')).bannerLabel(MAIN, second.id), '');

  check('the account on screen is remembered', accounts.setActive(second.id), true);
  accounts = new Accounts(file);
  check('and read back after a restart', accounts.active, second.id);
  check('with what each page said about itself', accounts.get(second.id).name, 'Work');

  /* One person's two numbers: the same name twice says nothing, so the rail
     and the banners say the number. */
  const third = accounts.add();
  accounts.report(third.id, { phone: '201000000003', name: 'Work' });
  check('two accounts with one name are told apart by number',
        [accounts.labelOf(second.id), accounts.labelOf(third.id)], ['+201000000002', '+201000000003']);

  while (accounts.add()) { /* up to the limit */ }
  check('the rail holds ' + LIMIT + ' accounts and no more', accounts.count, LIMIT);
  check('and says it is full', accounts.full, true);

  /* --------------------------------------------------------- removing */

  check('removing the account on screen puts the first one back',
        (accounts.remove(second.id), accounts.active), MAIN);
  for (const one of accounts.all()) if (one.id !== MAIN) accounts.remove(one.id);
  check('the last other account gone, the file goes too', fs.existsSync(file), false);

  /* -------------------------------------------------- what is believed */

  fs.writeFileSync(file, JSON.stringify({
    active: 'nobody',
    accounts: [
      { id: 'ffffffffffffffff', name: 'Second', phone: '201000000002' },
      { id: '../../etc', name: 'Escape' },
      { id: MAIN, name: 'First' },
      { id: 'ffffffffffffffff', name: 'Again' },
      { id: 'eeeeeeeeeeeeeeee', name: 'x'.repeat(500), phone: 'not a number' },
    ],
  }));
  accounts = new Accounts(file);
  check('the first account comes first, whatever the file said',
        accounts.all().map(one => one.id), [MAIN, 'ffffffffffffffff', 'eeeeeeeeeeeeeeee']);
  check('an id that is a path is dropped, and so is a repeat', accounts.get('../../etc'), null);
  check('a name is cut to a sane length', accounts.get('eeeeeeeeeeeeeeee').name.length, 200);
  check('and a number that is not one is forgotten', accounts.get('eeeeeeeeeeeeeeee').phone, '');
  check('an account on screen that does not exist is the first one', accounts.active, MAIN);
  check('a record that is not an object is nobody', clean('main'), null);

  fs.writeFileSync(file, '{ not json');
  check('a file that is not JSON is a profile with one account',
        new Accounts(file).all().map(one => one.id), [MAIN]);

  /* ---------------------------------------------------------- banners */

  const other = 'aaaaaaaaaaaaaaaa';
  check('the first account\'s banners are named as they always were', tagged(MAIN, '123@c.us'), '123@c.us');
  check('another account\'s carry the account', tagged(other, '123@c.us'), other + '\u001f123@c.us');
  check('nothing stays nothing', tagged(other, ''), '');
  check('a key reads back to its chat', untagged(other, tagged(other, '123@c.us')), '123@c.us');
  check('the first account does not claim another\'s key', untagged(MAIN, tagged(other, '123@c.us')), null);
  check('and another account does not claim the first\'s', untagged(other, '123@c.us'), null);
  check('nor a third account\'s', untagged('bbbbbbbbbbbbbbbb', tagged(other, '123@c.us')), null);
  check('a chat-list name is the first account\'s key', untagged(MAIN, 'Mega'), 'Mega');

  /* ------------------------------------------------------------- rail */

  const state = {
    self: MAIN, active: MAIN, canAdd: true,
    words: { add: 'Add Account', adding: 'New Account' },
    accounts: [
      { id: MAIN, label: 'Me', title: 'Me\n+201', picture: picture },
      { id: other, label: '', title: '', picture: '' },
    ],
  };
  const drawn = model(state, { [MAIN]: 3, [other]: 2 });
  check('the rail lists every account', drawn.accounts.map(one => one.id), [MAIN, other]);
  check('and rings the one on screen', drawn.accounts.map(one => one.current), [true, false]);
  check('the one on screen carries no count: WhatsApp\'s own Chats button has it',
        drawn.accounts.map(one => one.unread), [0, 2]);
  check('an account not yet scanned is called a new account', drawn.accounts[1].label, 'New Account');
  check('and there is a plus while there is room', drawn.add, { label: 'Add Account' });
  check('one account is a plus and nothing else',
        model({ ...state, accounts: [state.accounts[0]] }).accounts, []);
  check('a full rail has no plus', model({ ...state, canAdd: false }).add, null);
  check('a count that is not a number is none', model(state, { [other]: 'x' }).accounts[1].unread, 0);
  check('nothing said yet is nothing drawn', model(null), null);
  const behind = model({ ...state, self: other, active: MAIN }, { [MAIN]: 3, [other]: 2 });
  check('a page rings its own account, which is the one on screen whenever it is',
        behind.accounts.map(one => one.current), [false, true]);
  check('and carries the others\' counts, its own being in its Chats button',
        behind.accounts.map(one => one.unread), [3, 0]);
  check('a switch changes nothing a page draws',
        model({ ...state, active: other }, { [MAIN]: 3, [other]: 2 }), drawn);
  check('an app that does not say which page this is rings the one on screen',
        model({ ...state, self: undefined, active: other }).accounts.map(one => one.current), [false, true]);
  const frame = frameOf(drawn, 'rail');
  check('a count moving keeps the buttons that are drawn',
        frameOf(model(state, { [other]: 9 }), 'rail'), frame);
  check('and so does a new name or picture',
        frameOf(model({ ...state, accounts: [state.accounts[0], { id: other, label: 'Work', title: 'Work', picture: picture }] }), 'rail'), frame);
  check('another account takes new buttons',
        frameOf(model({ ...state, accounts: [...state.accounts, { id: 'bbbbbbbbbbbbbbbb', label: 'X' }] }), 'rail') === frame, false);
  check('and so does the plus going', frameOf(model({ ...state, canAdd: false }), 'rail') === frame, false);
  check('and the rail giving way to the login page\'s card', frameOf(drawn, 'float') === frame, false);
} finally {
  console.warn = quiet;
  fs.rmSync(dir, { recursive: true, force: true });
}

if (failures) {
  console.log(`\n${failures} account check(s) failed`);
  process.exit(1);
}
console.log('account checks pass');
