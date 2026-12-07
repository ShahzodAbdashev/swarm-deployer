// New deploy wizard: Package → Password → Changes → Review. Steps replace each other in history, so browser Back leaves the wizard.
import {$, alertBox, announce, btn, confirm, errDetail, field, fmtRel, fmtSize, go, h, icon, isDialogOpen, isMenuOpen, keepFocus, live, on, onLeave,
  put, pwInput, setBusy, setErr, setGuard, skeleton, skeletonRows, sset, toast} from './ui.js';
import {fun} from './fun.js';
import {API, basename, pkgTargets, draft, draftDirty, draftFormat, draftVersion, fmtTs, joinPath, movingText, resetDraft, session, setTitle,
  updateDraft} from './app.js';

export const WSTEPS = ['package', 'password', 'changes', 'review'];
const WLABEL = {package: 'Package', password: 'Password', changes: 'Changes', review: 'Review'};
const DISCARD = {title: 'Discard this deploy?', body: 'Nothing has been changed on the server.', cancel: 'Keep editing', confirm: 'Discard'};

export async function wizardCancel() {
  if (draftDirty() && !(await confirm(DISCARD))) return;
  resetDraft();
  setGuard(null);
  go('#/dashboard');
}

/** Leaving the wizard with data asks first; moving between steps or to Settings (and back) doesn't. */
const wizardGuard = target => (/^#\/(new|settings)(\/|$)/.test(target) || !draftDirty() ? null : {...DISCARD, onDiscard: resetDraft});

const STEPS = {package: packageStep, password: passwordStep, changes: changesStep, review: reviewStep};

/** Frame: stepper, the current step, footer with Back / Next. A step returns {node, validate, submit?, first?}. */
export function wizardPage(main, {step}) {
  const idx = WSTEPS.indexOf(step);
  if (step === 'review') session.fromReview = false;
  const viaReview = session.fromReview && step !== 'review';
  let ext = null;
  if (session.pendingErr && session.pendingErr.step === step) { ext = session.pendingErr; session.pendingErr = null; }
  let tried = !!session.tried[step];
  setTitle('New deploy · ' + WLABEL[step]);

  const formAlert = h('div');
  const next = btn('primary', viaReview ? 'Back to review' : idx < WSTEPS.length - 1 ? 'Next: ' + WLABEL[WSTEPS[idx + 1]] : 'Deploy', () => goNext());
  const ctx = {
    next, goNext: () => goNext(),
    setFormAlert: msg => put(formAlert, msg ? h('div', {style: {marginTop: 'var(--s5)'}}, alertBox('error', h('span', null, msg))) : null),
  };
  const S = STEPS[step](ctx);
  let shown = [];
  const show = errs => { shown.forEach(id => setErr(id, null)); shown = errs.map(([id, m]) => { setErr(id, m); return id; }); };
  const relive = () => { if (tried) show(S.validate()); };

  function goNext() {
    session.tried[step] = tried = true;
    const errs = S.validate();
    show(errs);
    if (errs.length) { $(errs[0][0])?.focus(); return; }
    if (S.submit) { S.submit(); return; }
    go(viaReview ? '#/new/review' : '#/new/' + WSTEPS[idx + 1], true);
  }

  const content = h('div', {class: 'step-body'}, S.node);
  put(main, h('div', {
    class: 'wrap', oninput: relive, onchange: relive,
    // Enter in a text/radio input advances
    onkeydown: e => {
      const t = e.target;
      if (e.key === 'Enter' && !e.defaultPrevented && t.tagName === 'INPUT' && !['checkbox', 'button', 'search'].includes(t.type)) { e.preventDefault(); goNext(); }
    },
    onclick: e => {
      const a = e.target.closest?.('a[href^="#/new/"]');
      if (a) { e.preventDefault(); go(a.getAttribute('href'), true); }
    },
  },
  h('div', {class: 'sr', role: 'heading', 'aria-level': '2'}, 'New deploy'),
  h('ol', {class: 'stepper', 'aria-label': 'Deploy steps'}, WSTEPS.map((s, i) => {
    const done = i < idx, c = i === idx;
    const inner = [h('span', {class: 'dot'}, done ? icon('check') : null), h('span', {class: 'lab'}, WLABEL[s])];
    return h('li', {class: done ? 'done' : c ? 'cur' : null, 'aria-current': c ? 'step' : null},
      done ? h('a', {href: '#/new/' + s, 'aria-label': WLABEL[s] + ' (done)'}, inner) : h('span', {'aria-label': c ? WLABEL[s] + ' (current)' : WLABEL[s]}, inner));
  })),
  h('div', {class: 'stepper-m', 'aria-hidden': 'true'},
    h('div', {class: 'micro muted'}, 'Step ' + (idx + 1) + ' of ' + WSTEPS.length + ' · ' + WLABEL[step]),
    h('div', {class: 'bar'}, h('i', {style: {width: ((idx + 1) * 100) / WSTEPS.length + '%'}}))),
  content, formAlert,
  h('div', {class: 'wfoot'},
    idx > 0 ? btn('ghost', [icon('chevron-left'), 'Back'], () => go('#/new/' + WSTEPS[idx - 1], true)) : null,
    h('span', {class: 'spacer'}), next)));

  setGuard(wizardGuard);
  on(document, 'keydown', e => {
    if (e.key === 'Escape' && !isDialogOpen() && !isMenuOpen() && !e.defaultPrevented) { e.preventDefault(); wizardCancel(); }
  });
  relive();
  // initial focus: the server error's field, else the step's first control, else the step title
  if (ext) {
    if ($(ext.field + '-err')) { show([[ext.field, ext.msg]]); $(ext.field)?.focus(); } else ctx.setFormAlert(ext.msg);
    if (step === 'password' && /wrong zip password/i.test(ext.msg)) content.append(fun('password_bad', {small: true}));
  } else {
    const f = S.first ? S.first() : content.querySelector('input,select,textarea');
    (f || content.querySelector('h1'))?.focus();
  }
  window.scrollTo(0, 0);
}

// ------------------------------------------------------------------ step 1: package

const pkey = p => p.path + '|' + (p.modified_at || '') + '|' + p.size;
const clock = () => new Date().toLocaleTimeString([], {hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23'});
const toSettings = () => { sset('sd.return', '#/new/package'); go('#/settings/targets'); };

/**
 * Browse the target's packages folder and pick a package, grouped by service, newest first.
 * The listing refreshes every 5 s (watch): files that show up later are marked New (or Uploading… while their size changes).
 */
function packageStep({goNext}) {
  const ok = live();
  let fs = null, cur = '', data = null, seq = 0, focusOnData = true; // fs: the target the packages are on
  let seen = null, fresh = new Set(), lastSize = new Map(), uploading = new Set(), query = '';
  const expanded = new Set(); // services showing all their packages
  const filterBox = h('input', {class: 'input pfilter', type: 'search', placeholder: 'Filter services…', 'aria-label': 'Filter services', hidden: true,
    oninput: () => { query = filterBox.value; renderBody(); }});
  const sub = h('div', {class: 'sub'}, skeleton('240px', 14));
  const crumbs = h('nav', {class: 'crumbs', 'aria-label': 'Folder'});
  const liveEl = h('span', {id: 'pkg-live', class: 'pkg-live muted', 'aria-live': 'off'});
  const list = h('div', {id: 'pkg', tabindex: '-1'}, skeletonRows(3));
  const setLive = good => { liveEl.className = 'pkg-live ' + (good ? 'muted' : 'warn'); liveEl.textContent = (good ? 'Watching · updated ' : "Couldn't refresh · ") + clock(); };

  /** Mark packages that weren't in the first listing of this folder; hold back ones still growing. */
  const watch = d => {
    const pkgs = (d.groups || []).flatMap(g => g.packages), prevSize = lastSize;
    lastSize = new Map(pkgs.map(p => [p.path, p.size]));
    if (!seen) { uploading = new Set(); seen = new Set(pkgs.map(pkey)); return; }
    uploading = new Set(pkgs.filter(p => !prevSize.has(p.path) || prevSize.get(p.path) !== p.size).map(p => p.path));
    let n = 0;
    for (const p of pkgs) {
      const k = pkey(p);
      if (seen.has(k) || uploading.has(p.path)) continue;
      seen.add(k);
      fresh.add(p.path);
      n++;
    }
    if (n) announce(n + ' new package' + (n > 1 ? 's' : ''));
  };

  async function load(path, quiet = false) {
    const my = ++seq;
    focusOnData = !quiet;
    if (!quiet) {
      if (path !== cur) seen = null; // a new folder starts a new watch; Refresh keeps the marks
      cur = path;
      data = null;
      renderCrumbs();
      put(list, skeletonRows(3));
    }
    if (seen === null) { fresh = new Set(); lastSize = new Map(); }
    let d;
    try { d = await API.packages(path, fs.id); } catch (e) {
      if (my !== seq || !ok()) return;
      if (quiet) setLive(false);
      else {
        put(list, alertBox('error', [h('span', null, "Couldn't list the packages folder. " + errDetail(e).detail),
          h('div', {class: 'row-flex', style: {flexWrap: 'wrap'}}, btn('ghost', 'Retry', () => load(cur)),
            h('button', {class: 'link', type: 'button', onclick: toSettings}, 'Target settings'))]));
      }
      return;
    }
    if (my !== seq || !ok()) return;
    watch(d);
    if (!quiet) { cur = d.path || path; updateDraft({path: cur}); }
    data = d;
    put(sub, 'Packages on ', h('span', {class: 'mono'}, (fs.name || fs.id) + ':' + cur));
    renderCrumbs();
    renderBody();
    setLive(true);
    // once a listing shows: focus the chosen (or first) package, unless the user already moved focus
    const a = document.activeElement;
    if (focusOnData && (a === document.body || a === $('main') || a === $('main').querySelector('h1'))) {
      (list.querySelector('input:checked') || list.querySelector('input[type=radio]'))?.focus();
    }
  }

  function renderCrumbs() {
    const segs = cur.split('/').filter(Boolean);
    put(crumbs, !fs || !cur ? null : [
      h('button', {type: 'button', 'aria-current': segs.length ? null : 'location', onclick: segs.length ? () => load('/') : null}, '/'),
      segs.map((s, i) => {
        const p = '/' + segs.slice(0, i + 1).join('/'), last = i === segs.length - 1;
        return [i ? h('span', {class: 'sep', 'aria-hidden': 'true'}, '/') : null,
          h('button', {type: 'button', 'aria-current': last ? 'location' : null, onclick: last ? null : () => load(p)}, s)];
      })]);
  }

  function renderBody() {
    const all = data.groups || [];
    const q = query.trim().toLowerCase();
    let groups = session.filter && all.some(g => g.service === session.filter) ? all.filter(g => g.service === session.filter) : all;
    if (q) groups = groups.filter(g => g.service.toLowerCase().includes(q));
    filterBox.hidden = all.length < 2;
    keepFocus(list, () => put(list,
      session.filter && groups.length !== all.length ? h('div', {style: {marginBottom: 'var(--s3)'}}, alertBox('info', h('span', null, 'Showing ', h('code', null, session.filter), ' only. ',
        h('button', {class: 'link', type: 'button', onclick: () => { session.filter = null; renderBody(); }}, 'Show all services')))) : null,
      data.dirs?.length ? h('div', {class: 'list', role: 'list', 'aria-label': 'Folders'},
        data.dirs.map(d => h('button', {class: 'drow', type: 'button', role: 'listitem', onclick: () => load(joinPath(data.path, d))}, icon('folder'), d + '/'))) : null,
      groups.length ? null : h('p', {class: 'list-empty'}, q ? 'No service matches "' + query + '".'
        : 'No packages in ' + data.path + '. Build Packager uploads <service>_<timestamp>.zip here; build_tar.sh zips (<name>.tar.zip) work too.'),
      groups.map(group)));
  }

  const SHOW = 3; // packages shown per service before "Show older"
  function group(g) {
    const gid = 'grp-' + g.service.replace(/[^A-Za-z0-9_-]/g, '_');
    const chosenIdx = g.packages.findIndex(p => p.path === draft.package_path);
    const open = expanded.has(g.service) || chosenIdx >= SHOW;
    const pkgs = open ? g.packages : g.packages.slice(0, SHOW), more = g.packages.length - pkgs.length;
    const newest = g.packages[0];
    return h('section', {class: 'pgroup' + (chosenIdx >= 0 ? ' has-pick' : '')},
      h('div', {class: 'pghead'},
        h('span', {class: 'pgicon', 'aria-hidden': 'true'}, g.service.slice(0, 1).toUpperCase()),
        h('h2', {id: gid}, g.service),
        g.mapped ? null : h('span', {class: 'badge', title: 'Never deployed from here'}, 'New service'),
        h('span', {class: 'spacer'}),
        h('span', {class: 'pgmeta muted'}, g.packages.length + ' package' + (g.packages.length > 1 ? 's' : '')
          + (newest ? ' · latest ' + fmtRel(newest.modified_at || newest.created_at) : ''))),
      h('div', {class: 'list', role: 'radiogroup', 'aria-labelledby': gid}, pkgs.map((p, i) => {
        const up = uploading.has(p.path), isNew = !up && fresh.has(p.path), chosen = draft.package_path === p.path;
        const pick = () => { if (!up) { updateDraft({package_path: p.path, package: g.service, path: data.path}); renderBody(); } };
        const size = p.size === null || p.size === undefined ? 'size unknown' : fmtSize(p.size);
        return h('label', {class: 'prow' + (isNew ? ' new' : ''), title: p.name, ondblclick: () => { pick(); goNext(); }},
          h('input', {type: 'radio', name: 'pkg', value: p.path, checked: chosen, disabled: up, onchange: pick}),
          p.format === 'tarzip'
            ? h('span', {class: 't'}, h('span', {class: 'mono'}, p.name), h('span', {class: 'muted'}, ' · ' + size + ' · ' + fmtRel(p.modified_at || p.created_at)),
              ' ', h('span', {class: 'badge fmt'}, /\.tar\.zip$/.test(p.name) ? 'tar.zip' : 'zip'),
              chosen && !p.ts ? h('span', {class: 'muted'}, ' · new version (deploy time)') : null)
            : h('span', {class: 't'}, h('span', {class: 'mono'}, fmtTs(p.ts)), h('span', {class: 'muted'}, ' · ' + size + ' · ' + fmtRel(p.created_at))),
          i === 0 ? h('span', {class: 'badge accent'}, 'Latest') : null,
          up ? h('span', {class: 'badge up'}, 'Uploading…') : isNew ? h('span', {class: 'badge new'}, 'New') : null);
      }),
      more > 0 || (open && g.packages.length > SHOW && chosenIdx < SHOW) ? h('button', {class: 'pmore', type: 'button', 'aria-expanded': String(open),
        onclick: () => { if (open) expanded.delete(g.service); else expanded.add(g.service); renderBody(); }},
      icon('chevron-down', open ? 'rot' : null), open ? 'Show fewer' : 'Show ' + more + ' older') : null));
  }

  API.config().then(cfg => {
    if (!ok()) return;
    const ts = pkgTargets(cfg);
    if (!ts.length) {
      put(sub, 'No packages folder is set up.');
      put(list, alertBox('warning', [h('b', null, 'Set the packages folder first'),
        h('span', null, 'Full path on the target server where the new image zips arrive.'),
        h('div', null, btn('secondary', 'Target settings', toSettings))], 'alert'));
      return;
    }
    const use = (t, path) => {
      fs = t;
      if (draft.target !== t.id) updateDraft({target: t.id, package_path: '', package: '', path: ''});
      load(path || t.packages_dir);
    };
    if (ts.length > 1) { // several targets: pick whose packages folder to browse (the deploy goes there too)
      const sel = h('select', {class: 'input', 'aria-label': 'Target server', style: {width: 'auto'}},
        ts.map(t => h('option', {value: t.id, selected: t.id === draft.target ? true : null}, t.name || t.id)));
      sel.addEventListener('change', () => use(ts.find(t => t.id === sel.value)));
      crumbs.before(sel);
    }
    const t0 = ts.find(t => t.id === draft.target) || ts[0];
    use(t0, draft.target === t0.id ? draft.path : '');
  }).catch(e => { if (ok()) put(list, alertBox('error', h('span', null, "Couldn't load settings. " + errDetail(e).detail))); });

  const t = setInterval(() => { if (!document.hidden && fs && data) load(cur, true); }, 5000);
  onLeave(() => clearInterval(t));

  return {
    node: [h('div', {class: 'step-head'}, h('h1', {tabindex: '-1'}, 'Choose a package'), sub),
      h('div', {class: 'row-flex', style: {marginBottom: 'var(--s3)', flexWrap: 'wrap'}},
        crumbs, h('span', {class: 'spacer'}), liveEl, btn('ghost', [icon('refresh'), 'Refresh'], () => { if (fs) load(cur); })),
      filterBox, h('p', {class: 'err', id: 'pkg-err', hidden: true}), list],
    validate: () => (draft.package_path ? [] : [['pkg', 'Choose a package to deploy.']]),
  };
}

// ------------------------------------------------------------------ step 2: password

/** The zip password set in Build Packager. Memory only: never stored, dropped when the wizard is left. */
function passwordStep() {
  const note = session.note;
  session.note = null;
  const pw = pwInput({autocomplete: 'off', 'data-secret': '1', value: draft.password});
  const caps = h('p', {class: 'help', hidden: true}, icon('alert'), ' Caps Lock is on');
  pw.input.addEventListener('input', () => { draft.password = pw.input.value; });
  pw.input.addEventListener('keyup', e => { caps.hidden = !e.getModifierState('CapsLock'); });
  return {
    node: [
      h('div', {class: 'step-head'}, h('h1', {tabindex: '-1'}, 'Unlock the package'),
        h('div', {class: 'sub'}, h('span', {class: 'mono', style: {overflowWrap: 'anywhere'}}, basename(draft.package_path)), h('a', {href: '#/new/package'}, 'Change'))),
      note ? h('div', {style: {marginBottom: 'var(--s5)'}}, alertBox('info', h('span', null, note))) : null,
      h('div', {class: 'stack'},
        field({id: 'zip_password', label: 'Zip password', help: "The password you set in Build Packager. It's used once and never saved."}, pw),
        caps,
        draftFormat() === 'tarzip' ? h('p', {class: 'help', id: 'pw-zipcrypto'}, 'build_tar.sh zips use ZipCrypto, which unpacks slowly (about 1 MB/s; watch the log). AES zips from Build Packager are much faster.') : null),
    ],
    validate: () => {
      const v = draft.password, m = !v ? 'Enter the zip password.' : v.length > 1024 ? 'Max 1024 characters.' : null;
      return m ? [['zip_password', m]] : [];
    },
    first: () => pw.input,
  };
}

// ------------------------------------------------------------------ step 3: changes

/**
 * GitHub-style diff of the package against the one deployed before it: file list with +/- counts, each file
 * collapsible, Unified or Split view. Read-only; Next always goes on (the Review step re-checks everything).
 */
function changesStep() {
  const ok = live();
  let data = null, view = session.diffView || 'unified';
  const sub = h('div', {class: 'sub'}, skeleton('260px', 14));
  const body = h('div', {id: 'changes', 'aria-busy': 'true'}, h('div', {class: 'diff-loading'},
    h('span', {class: 'loader', 'aria-hidden': 'true'}), h('span', null, 'Opening both packages and comparing files…')));
  const tab = (v, label) => h('button', {type: 'button', role: 'tab', class: 'dtab', 'aria-selected': String(view === v),
    onclick: () => { view = session.diffView = v; render(); }}, label);
  const tabs = h('div', {class: 'dtabs', role: 'tablist', 'aria-label': 'Diff view'});
  const BASE = {'last-deploy': 'the last deployed package', 'previous-package': 'the previous package in the folder'};

  function render() {
    put(tabs, tab('unified', 'Unified'), tab('split', 'Split'));
    if (!data) return;
    body.removeAttribute('aria-busy');
    if (!data.base) {
      put(sub, 'First deploy of this service: nothing earlier to compare with.');
      put(body, h('div', {class: 'dfile'}, h('div', {class: 'dhead'}, h('b', null, 'Package contents'), h('span', {class: 'spacer'}),
        h('span', {class: 'muted micro'}, data.listing.length + ' files')),
      h('ul', {class: 'dlist'}, data.listing.map(f => h('li', null, h('span', {class: 'badge add'}, 'A'), h('span', {class: 'mono'}, f.path),
        h('span', {class: 'muted micro'}, fmtSize(f.size)))))));
      return;
    }
    put(sub, 'Compared with ', h('span', {class: 'mono'}, data.base), h('span', {class: 'muted'}, ' (' + (BASE[data.base_reason] || 'earlier package') + ')'));
    if (data.base_error) { put(body, alertBox('warning', h('span', null, data.base_error))); return; }
    const fs = data.files;
    if (!fs.length) { put(body, alertBox('info', h('span', null, 'No file differs from ' + data.base + '.'))); return; }
    const adds = fs.reduce((n, f) => n + f.adds, 0), dels = fs.reduce((n, f) => n + f.dels, 0);
    put(body,
      h('div', {class: 'dsum'}, h('b', null, fs.length + ' file' + (fs.length > 1 ? 's' : '') + ' changed'),
        h('span', {class: 'add-t'}, '+' + adds), h('span', {class: 'del-t'}, '−' + dels), h('span', {class: 'spacer'}), tabs),
      h('nav', {class: 'dtoc', 'aria-label': 'Changed files'}, fs.map((f, i) => h('a', {href: '#df-' + i,
        onclick: e => { e.preventDefault(); const el = document.getElementById('df-' + i); el.open = true; el.scrollIntoView({block: 'start', behavior: 'smooth'}); }},
      stBadge(f), h('span', {class: 'mono'}, f.path), f.binary ? null : h('span', {class: 'micro'}, h('span', {class: 'add-t'}, '+' + f.adds), ' ', h('span', {class: 'del-t'}, '−' + f.dels))))),
      fs.map(fileCard));
  }

  const stBadge = f => h('span', {class: 'badge ' + {added: 'add', removed: 'del', modified: 'mod'}[f.status], title: f.status}, f.status[0].toUpperCase());
  const bar = f => { // GitHub's five little squares
    const t = f.adds + f.dels, a = t ? Math.round((f.adds / t) * 5) : 0;
    return h('span', {class: 'dbar', 'aria-hidden': 'true'}, [...Array(5)].map((_, i) => h('i', {class: i < a ? 'a' : i < (t ? 5 : 0) ? 'd' : null})));
  };

  function fileCard(f, i) {
    const big = f.adds + f.dels > 400;
    return h('details', {class: 'dfile', id: 'df-' + i, open: !big},
      h('summary', {class: 'dhead'}, icon('chevron-down', 'dchev'), stBadge(f), h('span', {class: 'mono dpath'}, f.path), h('span', {class: 'spacer'}),
        f.binary ? null : [h('span', {class: 'micro add-t'}, '+' + f.adds), h('span', {class: 'micro del-t'}, '−' + f.dels), bar(f)]),
      f.binary ? binary(f) : view === 'split' ? split(f) : unified(f),
      f.truncated ? h('p', {class: 'help dnote'}, 'Long diff: only the first part is shown.') : null);
  }

  function binary(f) {
    const sz = v => (v === null ? '—' : fmtSize(v));
    const what = f.path === 'image.tar' ? 'Docker image (the new version that will run)' : 'Binary file';
    return h('div', {class: 'dbin'}, icon(f.path === 'image.tar' ? 'download' : 'copy'), h('span', null, what),
      h('span', {class: 'mono'}, h('span', {class: 'del-t'}, sz(f.old_size)), ' → ', h('span', {class: 'add-t'}, sz(f.new_size))));
  }

  const num = v => h('td', {class: 'ln'}, v === null ? '' : String(v));
  const code = (k, t) => h('td', {class: 'code'}, h('span', {class: 'sg', 'aria-hidden': 'true'}, k === ' ' ? '' : k === '-' ? '−' : '+'), t);
  const hunkRow = (hd, cols) => h('tr', {class: 'hk'}, h('td', {colspan: String(cols)}, hd));

  function unified(f) {
    return h('div', {class: 'dscroll'}, h('table', {class: 'dt'}, h('tbody', null, f.hunks.map(hk => [hunkRow(hk.header, 3),
      hk.rows.map(([k, a, b, t]) => h('tr', {class: k === '-' ? 'del' : k === '+' ? 'add' : null}, num(a), num(b), code(k, t)))]))));
  }

  /** Side by side: a run of − lines pairs up with the + run after it. */
  function split(f) {
    const out = [];
    for (const hk of f.hunks) {
      out.push(hunkRow(hk.header, 4));
      const rs = hk.rows;
      for (let i = 0; i < rs.length;) {
        if (rs[i][0] === ' ') { const [, a, b, t] = rs[i++]; out.push(h('tr', null, num(a), code(' ', t), num(b), code(' ', t))); continue; }
        const dl = [], ad = [];
        while (i < rs.length && rs[i][0] === '-') dl.push(rs[i++]);
        while (i < rs.length && rs[i][0] === '+') ad.push(rs[i++]);
        for (let k = 0; k < Math.max(dl.length, ad.length); k++) {
          const d = dl[k], a = ad[k];
          out.push(h('tr', null,
            d ? [num(d[1]), h('td', {class: 'code del'}, h('span', {class: 'sg'}, '−'), d[3])] : [h('td', {class: 'ln empty'}), h('td', {class: 'code empty'})],
            a ? [num(a[2]), h('td', {class: 'code add'}, h('span', {class: 'sg'}, '+'), a[3])] : [h('td', {class: 'ln empty'}), h('td', {class: 'code empty'})]));
        }
      }
    }
    return h('div', {class: 'dscroll'}, h('table', {class: 'dt split'}, h('colgroup', null, h('col', {class: 'cl'}), h('col'), h('col', {class: 'cl'}), h('col')),
      h('tbody', null, out)));
  }

  const hello = h('div', {class: 'fun-slot'});
  Promise.resolve().then(() => API.changes(draft.package_path, draft.password, draft.target)).then(d => { // a throw lands in catch, never a blank page
    if (!ok()) return;
    data = d;
    render();
    put(hello, fun('password_ok', {small: true})); // the password worked: a short "unlocked" moment, then it folds away
    setTimeout(() => hello.classList.add('gone'), 3200);
  }).catch(e => {
    if (!ok()) return;
    const {status, detail} = errDetail(e);
    if (status === 400 && /^password:/.test(detail)) { toPassword(detail, false); return; }
    body.removeAttribute('aria-busy');
    put(sub, '');
    put(body, alertBox('warning', [h('span', null, "Couldn't compare the packages. " + detail), h('span', {class: 'help'}, 'You can still go on to Review.')]));
  });
  render();
  return {
    node: [h('div', {class: 'step-head'}, h('h1', {tabindex: '-1'}, 'What changed'), sub), hello, body],
    validate: () => [],
    first: () => null,
  };
}

// ------------------------------------------------------------------ step 4: review

/** "What will change": the running image goes out, the new one comes in, plus every side effect, in order. */
function changes(plan, ver, tar) {
  const tag = movingText(plan.moving_tag, plan.current_image) || ver || '<deploy time>';
  const line = (sign, cls, label, value) => h('div', {class: 'chg ' + cls},
    h('span', {class: 'sign', 'aria-hidden': 'true'}, sign), h('span', {class: 'chg-l'}, label), h('span', {class: 'mono chg-v'}, value));
  const steps = [
    ['Back up', 'current image tagged ' + plan.image_repo + ':backup-<when started>' + (tar ? ' and saved as .tar' : '')],
    ['Load', 'new image into Docker on the target'],
    plan.registry ? ['Push', 'to ' + plan.registry] : null,
    ['Update', 'service ' + plan.swarm_service + ' (rolling)'],
    ['Verify', plan.health_url ? 'health check ' + plan.health_url : 'the rollout converges'],
  ].filter(Boolean);
  return [
    h('h2', null, 'What will change on ', h('span', {class: 'mono'}, plan.target_name)),
    h('div', {class: 'chg-box'},
      line('−', 'del', 'Now running', plan.current_image || 'nothing (new service)'),
      line('+', 'add', 'After deploy', plan.image_repo + ':' + tag)),
    h('ol', {class: 'chg-steps'}, steps.map(([a, b], i) => h('li', {style: {animationDelay: i * 60 + 'ms'}}, h('b', null, a), ' ', b))),
  ];
}

/** Wrong zip password (from plan or create): back to the password step with the error on its field. */
function toPassword(detail, fromReview = true) {
  session.pendingErr = {step: 'password', field: 'zip_password', msg: detail};
  session.fromReview = fromReview;
  go('#/new/password', true);
}

/**
 * Where it goes is worked out, not picked: SERVICE_NAME / DEV_IMAGE_TAG / HEALTHCHECK_URL from the .gitlab-ci.yml in the zip
 * (else the last deploy of this package), the image repo from the running service.
 */
function reviewStep({next, setFormAlert}) {
  const ok = live();
  let plan = null, planErr = null;
  const dl = h('dl', {class: 'review'});
  const diff = h('div', {class: 'changes', id: 'review-changes', 'aria-live': 'polite'});
  const cb = h('input', {type: 'checkbox', id: 'save_tar', checked: !!session.saveTar,
    onchange: () => { session.saveTar = cb.checked; render(); }});

  function render() {
    const rows = [];
    const row = (label, value, step, mono) => rows.push(h('div', null, h('dt', null, label), h('dd', {class: mono ? 'mono' : null}, value),
      h('dd', {class: 'e'}, step ? h('a', {href: '#/new/' + step, 'aria-label': 'Edit ' + label, onclick: () => { session.fromReview = true; }}, 'Edit') : null)));
    row('Package', basename(draft.package_path), 'package', true);
    row('Password', '•••••••• set', 'password');
    const ver = draftVersion();
    if (planErr) row('Service', h('span', {class: 'danger', id: 'review-plan'}, planErr));
    else if (!plan) row('Service', h('span', {id: 'review-plan'}, 'Working out where it goes…'));
    else {
      const v = ver || '<deploy time>', loaded = ver ? draft.package.toLowerCase() + ':' + ver : 'the image in the tar';
      const from = plan.source === 'gitlab-ci' ? ' (SERVICE_NAME in .gitlab-ci.yml)' : ' (same as the last deploy)';
      row('Service', h('span', {id: 'review-plan'}, plan.swarm_service + ' on ' + plan.target_name + from));
      const tag = movingText(plan.moving_tag, plan.current_image) || v; // the service keeps this name (DEV_IMAGE_TAG)
      row('Image', loaded + ' → ' + plan.image_repo + ':' + tag + ', service updated to it' + (plan.registry ? ' · push to ' + plan.registry : ''), null, true);
      row('Health check', plan.health_url || 'None (the rollout must converge)', null, !!plan.health_url);
      row('Backup', 'Current image ' + plan.current_image + ' will be tagged ' + plan.image_repo + ':backup-<when started>'
        + (cb.checked ? ' (+ .tar)' : '') + (plan.registry ? ', pushed' : ''));
      row('On failure', 'Automatic rollback to the backup image (' + plan.image_repo + ':backup-<when started>), run under the same name '
        + plan.current_image);
    }
    put(dl, rows);
    put(diff, !plan ? h('div', {class: 'chg-wait'}, h('span', {class: 'skel', style: {width: '60%', height: '14px', display: 'block'}})) : changes(plan, ver, cb.checked));
  }

  if (session.saveTar === null) {
    API.config().then(c => { session.saveTar = !!c.options?.save_image_tar; if (ok()) { cb.checked = session.saveTar; render(); } }).catch(() => {});
  }
  API.plan(draft.package_path, draft.password, draft.target).then(p => { if (ok()) { plan = p; render(); } }).catch(e => {
    if (!ok()) return;
    const {status, detail} = errDetail(e);
    if (status === 400 && /^password:/.test(detail)) toPassword(detail);
    else { planErr = detail; render(); }
  });

  async function submit() {
    setFormAlert(null);
    const body = {package_path: draft.package_path, password: draft.password, target: draft.target, save_image_tar: session.saveTar};
    setBusy(next, 'Starting…');
    let job;
    try { job = await API.createDeploy(body); } catch (e) {
      setBusy(next, null);
      body.password = '';
      const {status, detail} = errDetail(e);
      if (status === 400 && /^password:/.test(detail)) { toPassword(detail); return; }
      if (status === 0) { toast("Can't reach the local server.", 'error', {label: 'Retry', run: () => submit()}); return; }
      setFormAlert(detail);
      return;
    }
    body.password = '';
    resetDraft();
    setGuard(null);
    location.replace('#/deploys/' + job.id);
  }

  render();
  return {
    node: [h('div', {class: 'step-head'}, h('h1', {tabindex: '-1'}, 'Review and deploy'), h('div', {class: 'sub'}, 'Nothing has changed on the server yet.')),
      diff, dl,
      h('label', {class: 'cbx', style: {marginTop: 'var(--s5)'}}, cb,
        h('span', null, 'Also save the current image as a .tar backup',
          h('span', {class: 'help', style: {display: 'block'}}, 'Slower, but the rollback still works if the backup tag is removed.')))],
    validate: () => (plan ? [] : [['review-plan', planErr || 'Still working out where it goes…']]),
    submit,
    first: () => null,
  };
}
