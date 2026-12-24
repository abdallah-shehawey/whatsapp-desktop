/*
 * Where a download goes. The chooser is Electron's and the desktop's; what is
 * this client's is the folder it opens in, and, with the chooser off, the name
 * a file is given in ~/Downloads. That name is the one thing here that can lose
 * a file: pictures sent together are called the same and saved in one go.
 *
 * The real code from main.js, on downloads and a disk that are stand-ins.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { EventEmitter } = require('events');

const main = fs.readFileSync(path.join(__dirname, '../src/main.js'), 'utf8');
const slice = (from, to) => {
  const start = main.indexOf(from);
  const end = main.indexOf(to, start);
  if (start < 0 || end < 0) throw new Error(`Could not find "${from}" in main.js`);
  return main.slice(start, end);
};

let failures = 0;
const check = (label, got, want) => {
  if (JSON.stringify(got) === JSON.stringify(want)) { console.log('  ok   ' + label); return; }
  failures++;
  console.log('  FAIL ' + label + '\n         got  ' + JSON.stringify(got) +
              '\n         want ' + JSON.stringify(want));
};

/* The client with its accounts, each with a session of its own, and one disk. */
const build = (settings = {}, disk = ['/home/me/Downloads/'], accounts = 1) => {
  const data = { 'media.ask-where-to-save': false, ...settings };
  const files = new Set(disk), said = [];
  const context = {
    console: { log: (...words) => said.push(require('util').format(...words)) }, path, String,
    fs: { existsSync: file => files.has(file),
          statSync: file => { if (!files.has(file + '/')) throw new Error('ENOENT'); return { isDirectory: () => true }; } },
    config: { get: key => data[key], set: (key, value) => { data[key] = value; }, save() { data.saved = true; } },
    app: { getPath: () => '/home/me/Downloads' },
  };
  vm.runInNewContext(slice('const downloadStart = () =>', '/* WhatsApp asks for notifications') +
    '\nglobalThis.wireDownloads = wireDownloads;', context, { filename: 'main.js (downloads)' });
  const sessions = Array.from({ length: accounts }, () => new EventEmitter());
  for (const one of sessions) context.wireDownloads(one);
  const download = (name, session = sessions[0]) => {
    const item = new EventEmitter();
    Object.assign(item, {
      path: '', getFilename: () => name, getSavePath: () => item.path,
      setSavePath: target => { item.path = target; },
      setSaveDialogOptions: options => { item.dialog = options; },
      end: (state = 'completed') => { if (state === 'completed') files.add(item.path); item.emit('done', {}, state); },
    });
    session.emit('will-download', {}, item);
    return item;
  };
  return { data, files, said, sessions, download };
};
const inDownloads = item => path.relative('/home/me/Downloads', item.path);

{
  const PHOTO = 'WhatsApp Image 2026-12-22 at 4.05.32 PM.jpeg';
  const { download, said, files } = build();
  const album = [PHOTO, PHOTO, PHOTO].map(name => download(name));
  check('three pictures of one name, saved at once, get three names', album.map(inDownloads),
        [PHOTO, 'WhatsApp Image 2026-12-22 at 4.05.32 PM (1).jpeg', 'WhatsApp Image 2026-12-22 at 4.05.32 PM (2).jpeg']);
  for (const item of album) item.end();
  check('and a fourth, once they are there, the next one', inDownloads(download(PHOTO)),
        'WhatsApp Image 2026-12-22 at 4.05.32 PM (3).jpeg');
  check('each of them is told of in the log', said.filter(line => line.startsWith('downloaded ')).length, 3);
  check('nothing was written over', files.size, 4);
}
{
  const { download, sessions } = build({}, ['/home/me/Downloads/'], 2);
  check('two accounts saving the same name are kept apart as well',
        [download('list.pdf', sessions[0]), download('list.pdf', sessions[1])].map(inDownloads), ['list.pdf', 'list (1).pdf']);
}
{
  const { download, said } = build({}, ['/home/me/Downloads/', '/home/me/Downloads/plan.pdf']);
  const first = download('plan.pdf');
  check('a name that is on the disk already is left alone', inDownloads(first), 'plan (1).pdf');
  first.end('interrupted');
  check('one that did not make it says so', said, ['download interrupted: plan.pdf']);
  check('and gives its name back', inDownloads(download('plan.pdf')), 'plan (1).pdf');
}
{
  const { download, data, said } = build({ 'media.ask-where-to-save': true, 'media.download-dir': '/mnt/stick' });
  const item = download('plan.pdf');
  check('with the chooser on, the place is left to it', item.path, '');
  check('it opens in ~/Downloads when the folder used last is not there', item.dialog, { defaultPath: '/home/me/Downloads/plan.pdf' });
  item.path = '/home/me/Work/plan.pdf';
  item.end();
  check('and what was chosen is where the next one opens', [data['media.download-dir'], data.saved], ['/home/me/Work', true]);
  const waved = download('other.pdf');
  waved.end('cancelled');
  check('the chooser waved away is a cancelled download, and changes nothing',
        [said.at(-1), data['media.download-dir']], ['download cancelled: other.pdf', '/home/me/Work']);
}

console.log(failures ? `\n${failures} download check(s) failed` : '\ndownload checks pass');
process.exit(failures ? 1 : 0);
