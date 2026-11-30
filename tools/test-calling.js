/*
 * Calls in every account: the one flag WhatsApp keys calling off, answered yes
 * from the moment its module is defined, and nothing else touched.
 *
 * The runtime here is a small copy of the shape of Meta's own: a global
 * `__d(name, deps, factory, flags)` that the runtime assigns, a `require` that
 * runs a factory once with the exports object last among its arguments, and
 * definitions queued in `__d_stub` before the runtime arrives and replayed
 * through `__d` once it has.
 */
'use strict';

const calling = require('../src/page/calling.js');

let failures = 0;
const check = (label, got, want) => {
  if (JSON.stringify(got) === JSON.stringify(want)) { console.log('  ok   ' + label); return; }
  failures++;
  console.log('  FAIL ' + label + '\n         got  ' + JSON.stringify(got) +
              '\n         want ' + JSON.stringify(want));
};

/* A runtime in the shape of Meta's, assigned onto `view` the way theirs is. */
const runtime = view => {
  const modules = {};
  const require = name => {
    const mod = modules[name];
    if (!mod) throw new Error('Requiring unknown module "' + name + '"');
    if (!mod.done) {
      mod.done = true;
      const module = { exports: mod.exports };
      mod.factory(view, require, require, require, module, null, mod.exports);
    }
    return mod.exports;
  };
  view.__d = function (name, deps, factory) { modules[name] = { factory, exports: {}, done: false }; };
  view.require = require;
  if (view.__d_stub) for (const args of view.__d_stub) view.__d.apply(null, args);
  return require;
};

/* WhatsApp's flags module, as it reads in the client: one export reads a flag,
   from an implementation set later, and answers the flag's default until then. */
const flags = values => function (t, n, r, o, a, i, l) {
  let impl = null;
  l.getABPropConfigValue = name => (impl ? impl(name) : false);
  l.setGetABPropConfigValueImpl = fn => { impl = fn; };
  l.values = values;
};

const said = [];
const log = message => said.push(message);

/* ---------------------------------------------------- an account without it */

let view = {};
check('the hook goes in before WhatsApp has a runtime', calling.install(view, log), true);
check('and a second time changes nothing', calling.install(view, log), false);
let load = runtime(view);
view.__d('WAWebABProps', [], flags(), 98);
view.__d('WAWebSomethingElse', [], (t, n, r, o, a, i, l) => { l.getABPropConfigValue = () => 'theirs'; }, 98);
let props = load('WAWebABProps');
props.setGetABPropConfigValueImpl(name => ({ enable_web_calling: false, web_image_max_edge: 1600 })[name]);
check('an account whose calling flag is off is answered yes', props.getABPropConfigValue('enable_web_calling'), true);
check('every other flag is the account\'s own', props.getABPropConfigValue('web_image_max_edge'), 1600);
check('and the module\'s other exports are untouched', typeof props.setGetABPropConfigValueImpl, 'function');
check('another module with an export of the same name is left alone',
      load('WAWebSomethingElse').getABPropConfigValue('enable_web_calling'), 'theirs');
check('the log says why the button is there, once',
      (props.getABPropConfigValue('enable_web_calling'), said.filter(line => /calls:/.test(line)).length), 1);
check('the late path has nothing left to do', calling.late(view, log), false);

/* ------------------------------------------------ an account that has it */

said.length = 0;
view = {};
calling.install(view, log);
load = runtime(view);
view.__d('WAWebABProps', [], flags(), 98);
props = load('WAWebABProps');
props.setGetABPropConfigValueImpl(name => name === 'enable_web_calling');
check('an account that already has calling keeps it', props.getABPropConfigValue('enable_web_calling'), true);
check('and nothing is logged for it', said, []);

/* -------------------------------------- definitions queued before the runtime */

view = {};
calling.install(view, log);
view.__d = function () { (view.__d_stub = view.__d_stub || []).push(arguments); };
view.__d('WAWebABProps', [], flags(), 98);
load = runtime(view);
props = load('WAWebABProps');
props.setGetABPropConfigValueImpl(() => false);
check('a definition queued before the runtime arrived is answered too',
      props.getABPropConfigValue('enable_web_calling'), true);

/* ------------------------------------------------------- the hook missed */

said.length = 0;
view = {};
load = runtime(view);              // no hook: a runtime that got in first
view.__d('WAWebABProps', [], flags(), 98);
check('without the hook the flag is the account\'s own', load('WAWebABProps').getABPropConfigValue('enable_web_calling'), false);
check('the late path answers it once the client is up', calling.late(view, log), true);
check('and from then on it is yes', load('WAWebABProps').getABPropConfigValue('enable_web_calling'), true);
check('the late path is taken once', calling.late(view, log), false);
check('a page with no registry is no answer, not an error', calling.late({}, log), false);
check('and a registry without the module is the same', calling.late({ require: () => { throw new Error('unknown'); } }, log), false);

if (failures) { console.log('\n' + failures + ' failed'); process.exit(1); }
console.log('\ncalling: all passed');
