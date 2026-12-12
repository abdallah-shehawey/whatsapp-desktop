/*
 * WhatsApp's module registry, asked without setting off its error reports.
 *
 * The runtime here has the shape of Meta's where it matters: a table of
 * records under require('__debug').modulesMap, a record that is a placeholder
 * until its module is defined, a dependency cursor (depPosition) that reaches
 * the end of its dependencies when they are all in place, and a require that,
 * like Meta's inside its ErrorGuard, does not throw on a module it cannot hand
 * over: it reports the error to a listener and answers undefined. The listener
 * is what WhatsApp Web forwards to Meta, so every report here is one too many.
 */
'use strict';

const registry = require('../src/page/registry.js');

let failures = 0;
const check = (label, got, want) => {
  if (JSON.stringify(got) === JSON.stringify(want)) { console.log('  ok   ' + label); return; }
  failures++;
  console.log('  FAIL ' + label +
              '\n         got  ' + JSON.stringify(got) +
              '\n         want ' + JSON.stringify(want));
};

const runtime = () => {
  const table = {};
  const reports = [];
  const asked = [];
  const record = id => table[id] || (table[id] = {
    id, exports: null, factory: undefined, factoryFinished: false,
    dependencies: undefined, depPosition: 0, hasError: false,
  });
  const isReady = r => r.dependencies != null && r.depPosition >= r.dependencies.length;
  const define = (id, deps, factory) => {
    const r = record(id);
    r.factory = factory;
    r.dependencies = deps.map(record);
    r.depPosition = 0;
    while (r.depPosition < r.dependencies.length && isReady(r.dependencies[r.depPosition])) r.depPosition++;
  };
  const require = id => {
    asked.push(id);
    if (id === '__debug') return { modulesMap: table };
    const r = table[id];
    if (r && (r.exports != null || r.factoryFinished)) return r.exports;
    if (!r) { reports.push('Requiring unknown module "' + id + '"'); return undefined; }
    if (r.hasError) { reports.push('Requiring module "' + id + '" which threw an exception'); return undefined; }
    if (!isReady(r)) { reports.push('Requiring module "' + id + '" with unresolved dependencies'); return undefined; }
    r.exports = {};
    try { r.factory(r.exports); } catch (err) { r.hasError = true; r.exports = null; reports.push(err.message); return undefined; }
    r.factoryFinished = true;
    return r.exports;
  };
  return { table, reports, asked, define, record, view: { require } };
};

/* ----------------------------------------------------------- not there yet */

let rt = runtime();
check('a module that was never defined is not asked for', registry.grab(rt.view, 'WAWebCmd'), null);
check('and nothing is reported', rt.reports, []);
check('only the table was looked at', rt.asked, ['__debug']);

rt.record('WAWebCmd');
check('a placeholder another module made for it is not asked for either',
      registry.grab(rt.view, 'WAWebCmd'), null);
check('and still nothing is reported', rt.reports, []);

rt.define('WAWebCmd', ['WAWebCmdDeps'], exports => { exports.Cmd = { name: 'cmd' }; });
check('nor is one defined but still waiting for what it needs',
      registry.grab(rt.view, 'WAWebCmd'), null);
check('which would have been an unresolved-dependency report', rt.reports, []);

/* ------------------------------------------------------------------ there */

rt = runtime();
rt.define('WAWebCmd', [], exports => { exports.Cmd = { name: 'cmd' }; });
check('a module defined with everything in place is built and handed over',
      registry.grab(rt.view, 'WAWebCmd'), { Cmd: { name: 'cmd' } });
check('and asked for once, by name', rt.asked.filter(id => id === 'WAWebCmd').length, 1);
check('a module already built is handed over too',
      registry.grab(rt.view, 'WAWebCmd'), { Cmd: { name: 'cmd' } });
check('the table is looked up once per registry, not once per name',
      rt.asked.filter(id => id === '__debug').length, 1);
check('nothing at all was reported', rt.reports, []);

rt.define('WAWebBroken', [], () => { throw new Error('the factory threw'); });
registry.grab(rt.view, 'WAWebBroken');
const reportsAfterFirst = rt.reports.length;
check('a module whose factory threw is not asked for a second time',
      registry.grab(rt.view, 'WAWebBroken'), null);
check('so its failure is reported once, by WhatsApp, and not again by us',
      rt.reports.length, reportsAfterFirst);

/* A name that happens to be a property of every object is not a module. */
check('a name off Object.prototype is no module', registry.grab(rt.view, 'constructor'), null);

/* ------------------------------------------------------ without the table */

const plain = { require: id => { if (id === 'WAWebCmd') return { Cmd: 1 }; throw new Error('unknown ' + id); } };
check('a registry with no table is asked the way it always was',
      registry.grab(plain, 'WAWebCmd'), { Cmd: 1 });
check('and a name it throws on is still a null', registry.grab(plain, 'WAWebNothing'), null);
check('a page with no registry at all is a null', registry.grab({}, 'WAWebCmd'), null);
check('and so is no page', registry.grab(null, 'WAWebCmd'), null);

/* ------------------------------------------------------------- the records */

check('a record already built is ready', registry.ready({ factoryFinished: true }), true);
check('a defined record with its last dependency in place is ready',
      registry.ready({ exports: null, dependencies: [{}, {}], depPosition: 2 }), true);
check('one still waiting on its second is not',
      registry.ready({ exports: null, dependencies: [{}, {}], depPosition: 1 }), false);
check('a placeholder is not', registry.ready({ exports: null, dependencies: undefined, depPosition: 0 }), false);
check('nor is a record that threw', registry.ready({ hasError: true, factoryFinished: false }), false);

console.log(failures ? `\n${failures} failed` : '\nregistry checks pass');
process.exit(failures ? 1 : 0);
