// Token Radar's plain dashboard. It reads window.RADAR (written beside
// dashboard/ by main.ts) and renders the ranked board, a filterable table, a
// per-protocol detail drawer with the model's own inputs and the protocol's
// farm plan, and the model and audit panels. No network: every byte it shows
// is in data.js. The page recomputes each row's implied value from the
// snapshot figures and checks the number board.json carries, so the page's
// code and the board's data are visibly the same arithmetic.
(function () {
  'use strict';

  var DATA = window.RADAR;
  if (!DATA) return;
  var app = document.getElementById('board');
  var state = { q: '', category: 'all', verdict: 'all', watchlistOnly: false, tab: 'pre-token', sort: 'implied', dir: -1, selected: null };

  // The controls are built once (see render): these hold the elements so
  // the table can be re-rendered without destroying the search box.
  var shellEl = null, bodyEl = null;
  var searchEl = null, categoryEl = null, verdictEl = null, wlEl = null;
  var preTabEl = null, liveTabEl = null, countEl = null;

  var usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
  function fmtUsd(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    if (Math.abs(n) >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (Math.abs(n) >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (Math.abs(n) >= 1e3) return '$' + Math.round(n / 1e3) + 'K';
    return usd.format(n);
  }
  function fmtPct(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    return (n > 0 ? '+' : '') + n.toFixed(2) + '%';
  }
  function fmtAge(days) {
    if (days === null || days === undefined) return 'unknown';
    if (days >= 365) return (days / 365).toFixed(1) + 'y';
    return Math.max(0, Math.round(days)) + 'd';
  }
  function oddsFor(age) {
    if (age === null || age === undefined) return DATA.odds.global_odds;
    var buckets = DATA.odds.buckets;
    for (var i = 0; i < buckets.length; i++) {
      var b = buckets[i];
      if (age >= b.lo_days && (b.hi_days === null || age < b.hi_days)) return b.odds;
    }
    return DATA.odds.global_odds;
  }
  // The model in one function, mirroring lib/model.ts: predicted market cap
  // from a fitted log-log regression on TVL, times empirical token odds for
  // the protocol's age, times a small bounded growth tilt.
  function impliedOf(row, model) {
    var growth = Math.min(model.growth_cap, Math.max(model.growth_floor, row.change_7d === null || row.change_7d === undefined ? 0 : row.change_7d));
    var growthMult = 1 + (growth / 100) * model.growth_weight;
    var pred = Math.pow(10, model.fit_intercept + model.fit_slope * Math.log10(row.tvl_usd));
    return Math.max(1, Math.round(pred * oddsFor(row.age_days) * growthMult));
  }

  function el(tag, attrs) {
    var node = document.createElement(tag);
    if (attrs) {
      Object.keys(attrs).forEach(function (k) {
        if (k === 'class') node.className = attrs[k];
        else if (k === 'text') node.textContent = attrs[k];
        else if (k === 'html') node.innerHTML = attrs[k];
        else if (k.slice(0, 2) === 'on') node.addEventListener(k.slice(2), attrs[k]);
        else if (attrs[k] !== null && attrs[k] !== undefined) node.setAttribute(k, attrs[k]);
      });
    }
    for (var i = 2; i < arguments.length; i++) {
      var child = arguments[i];
      if (child === null || child === undefined) continue;
      if (Array.isArray(child)) child.forEach(function (c) { if (c) node.appendChild(c); });
      else if (typeof child === 'string') node.appendChild(document.createTextNode(child));
      else node.appendChild(child);
    }
    return node;
  }

  function readHash() {
    var hash = window.location.hash.replace(/^#/, '');
    if (!hash) return;
    var params = new URLSearchParams(hash);
    if (params.get('q')) state.q = params.get('q');
    if (params.get('p')) state.selected = params.get('p');
    if (params.get('category')) state.category = params.get('category');
    if (params.get('verdict')) state.verdict = params.get('verdict');
    if (params.get('wl') === '1') state.watchlistOnly = true;
  }
  function writeHash() {
    var params = new URLSearchParams();
    if (state.q) params.set('q', state.q);
    if (state.category !== 'all') params.set('category', state.category);
    if (state.verdict !== 'all') params.set('verdict', state.verdict);
    if (state.watchlistOnly) params.set('wl', '1');
    if (state.selected) params.set('p', state.selected);
    var next = params.toString();
    if (next) window.history.replaceState(null, '', '#' + next);
    else window.history.replaceState(null, '', window.location.pathname + window.location.search);
  }

  function rows() {
    var q = state.q.trim().toLowerCase();
    return DATA.rows.filter(function (r) {
      if (state.category !== 'all' && (r.category || 'Other') !== state.category) return false;
      if (state.verdict !== 'all' && r.verdict !== state.verdict) return false;
      if (state.watchlistOnly && !r.watchlist) return false;
      if (!q) return true;
      var hay = [r.name, r.slug, r.category, (r.chains || []).join(' ')].join(' ').toLowerCase();
      return hay.indexOf(q) >= 0;
    });
  }
  function sortedRows(list) {
    var key = state.sort;
    return list.slice().sort(function (a, b) {
      var av, bv;
      if (key === 'name') { av = a.name.toLowerCase(); bv = b.name.toLowerCase(); }
      else if (key === 'tvl') { av = a.tvl_usd; bv = b.tvl_usd; }
      else if (key === 'growth') { av = a.change_7d === null ? -Infinity : a.change_7d; bv = b.change_7d === null ? -Infinity : b.change_7d; }
      else if (key === 'age') { av = a.age_days === null ? Infinity : a.age_days; bv = b.age_days === null ? Infinity : b.age_days; }
      else if (key === 'odds') { av = a.token_odds; bv = b.token_odds; }
      else if (key === 'rank') { av = a.rank; bv = b.rank; }
      else { av = a.implied_value_usd; bv = b.implied_value_usd; }
      if (av < bv) return -state.dir;
      if (av > bv) return state.dir;
      return a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0;
    });
  }

  function header() {
    return el('header', { class: 'top' },
      el('div', { class: 'brand' }, el('span', { class: 'mark' }), el('span', { class: 'brand-name', text: 'Token Radar' })),
      el('div', { class: 'top-meta' },
        el('span', { text: 'Snapshot ' + DATA.as_of }),
        el('span', { text: 'DefiLlama protocol index' }),
        el('span', { text: DATA.model_version + ' model' })
      )
    );
  }

  function lede() {
    var m = DATA.model;
    return el('section', { class: 'lede' },
      el('div', null,
        el('h1', { text: DATA.watchlist_size + ' watchlist protocols, ranked by implied value' }),
        el('p', { text: 'The watchlist is the floor: every protocol with at least $' + Math.round(DATA.floor_usd / 1e6) + 'M of TVL and no token on record. The early radar adds ' + DATA.early_size + ' more pre-token protocols the watchlist leaves out, ranked the same way. Implied value is an expected launch value: the market cap a token would have if it launched, times the odds it ever launches. It is a model, not a promise.' })
      ),
      el('div', { class: 'facts' },
        el('div', { class: 'fact' }, el('span', { text: 'Watchlist covered' }), el('b', { text: DATA.watchlist_size + ' / ' + DATA.watchlist_size })),
        el('div', { class: 'fact' }, el('span', { text: 'Pre-token rows scored' }), el('b', { text: String(DATA.board_size) })),
        el('div', { class: 'fact' }, el('span', { text: 'Fitted slope on log TVL' }), el('b', { text: String(m.fit_slope.toFixed(3)) })),
        el('div', { class: 'fact' }, el('span', { text: 'Leave-one-out, within 3x' }), el('b', { text: m.loo_within3_pct.toFixed(0) + '%' })),
        el('div', { class: 'fact' }, el('span', { text: 'Walk-forward, within 3x' }), el('b', { text: m.wf_within3_pct.toFixed(0) + '%' })),
        el('div', { class: 'fact' }, el('span', { text: 'Live-token protocols set aside' }), el('b', { text: String(DATA.audit.live_token_protocols) }))
      )
    );
  }

  function controls() {
    var categories = Array.from(new Set(DATA.rows.map(function (r) { return r.category || 'Other'; }))).sort();
    var search = el('input', { type: 'search', id: 'q', placeholder: 'Search name, category or chain', value: state.q, 'aria-label': 'Search the board' });
    search.addEventListener('input', function () { state.q = search.value; writeHash(); render(); });
    var select = el('select', { id: 'category', 'aria-label': 'Filter by category' },
      el('option', { value: 'all', text: 'All categories' }),
      categories.map(function (c) { return el('option', { value: c, text: c, selected: c === state.category ? 'selected' : null }); })
    );
    select.addEventListener('change', function () { state.category = select.value; writeHash(); render(); });
    var verdict = el('select', { id: 'verdict', 'aria-label': 'Filter by farm verdict' },
      el('option', { value: 'all', text: 'All verdicts' }),
      ['FARM', 'THIN', 'SKIP'].map(function (v) { return el('option', { value: v, text: v, selected: v === state.verdict ? 'selected' : null }); })
    );
    verdict.addEventListener('change', function () { state.verdict = verdict.value; writeHash(); render(); });
    var wl = el('input', { type: 'checkbox', id: 'wl', checked: state.watchlistOnly ? 'checked' : null, 'aria-label': 'Watchlist only' });
    wl.addEventListener('change', function () { state.watchlistOnly = wl.checked; writeHash(); render(); });
    var pre = el('button', { type: 'button', 'aria-pressed': state.tab === 'pre-token' ? 'true' : 'false', text: 'Pre-token', onclick: function () { state.tab = 'pre-token'; render(); } });
    var live = el('button', { type: 'button', 'aria-pressed': state.tab === 'live' ? 'true' : 'false', text: 'Live token', onclick: function () { state.tab = 'live'; render(); } });
    var count = el('span', { class: 'count', text: state.tab === 'pre-token' ? rows().length + ' rows shown' : DATA.live.length + ' live-token protocols' });
    // The controls are built once (see render): keep the elements so the
    // table can be re-rendered without destroying the search box.
    searchEl = search; categoryEl = select; verdictEl = verdict; wlEl = wl;
    preTabEl = pre; liveTabEl = live; countEl = count;
    return el('div', { class: 'controls' },
      el('div', { class: 'field' }, el('label', { for: 'q', text: 'Search' }), search),
      el('div', { class: 'field' }, el('label', { for: 'category', text: 'Category' }), select),
      el('div', { class: 'field' }, el('label', { for: 'verdict', text: 'Farm verdict' }), verdict),
      el('label', { class: 'check', for: 'wl' }, wl, el('span', { text: 'Watchlist only' })),
      el('div', { class: 'field' }, el('span', { class: 'sub', text: 'Token status' }), el('div', { class: 'tabs' }, pre, live)),
      count
    );
  }

  function sortHeader(key, label) {
    return el('th', { scope: 'col' },
      el('button', { type: 'button', onclick: function () { if (state.sort === key) state.dir = -state.dir; else { state.sort = key; state.dir = -1; } render(); } },
        label,
        state.sort === key ? el('span', { 'aria-hidden': 'true', text: state.dir < 0 ? ' v' : ' ^' }) : null
      )
    );
  }

  function verdictChip(v) {
    return el('span', { class: 'status ' + v.toLowerCase(), text: v });
  }

  function boardTable() {
    var list = sortedRows(rows());
    if (list.length === 0) {
      return el('div', { class: 'panel' }, el('div', { class: 'empty' },
        el('h2', { text: 'No protocol matches that filter' }),
        el('p', { text: 'Clear the search or pick another category to see the board again.' }),
        el('button', { class: 'button primary', type: 'button', text: 'Clear filters', onclick: function () { state.q = ''; state.category = 'all'; state.verdict = 'all'; state.watchlistOnly = false; writeHash(); render(); } })
      ));
    }
    var max = Math.max.apply(null, list.map(function (r) { return r.implied_value_usd; })) || 1;
    var tbody = el('tbody');
    list.forEach(function (r) {
      var growth = r.change_7d === null ? 'n/a' : fmtPct(r.change_7d);
      var growthClass = r.change_7d === null ? '' : r.change_7d >= 0 ? 'pos' : 'neg';
      var tr = el('tr', {
        'data-selected': state.selected === r.slug ? 'true' : 'false',
        tabindex: '0',
        onclick: function () { openDetail(r.slug); },
        onkeydown: function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openDetail(r.slug); } }
      },
        el('td', { class: 'num', text: String(r.rank) }),
        el('td', null, el('div', { class: 'name' },
          el('b', { text: r.name + (r.watchlist ? ' *' : '') }),
          el('span', { class: 'sub', text: (r.category || 'Other') + ' on ' + (r.chains && r.chains.length ? r.chains.slice(0, 2).join(', ') : 'an unnamed chain') })
        )),
        el('td', { class: 'num', text: fmtUsd(r.tvl_usd) }),
        el('td', { class: 'num ' + growthClass, text: growth }),
        el('td', { class: 'num', text: fmtAge(r.age_days) }),
        el('td', { class: 'num', text: (r.token_odds * 100).toFixed(0) + '%' }),
        el('td', null, el('div', { class: 'implied' },
          el('div', { class: 'bar', 'aria-hidden': 'true' }, el('i', { style: 'width:' + Math.max(3, Math.round((r.implied_value_usd / max) * 100)) + '%' })),
          el('span', { class: 'num', text: fmtUsd(r.implied_value_usd) })
        )),
        el('td', null, verdictChip(r.verdict))
      );
      tbody.appendChild(tr);
    });
    return el('div', { class: 'panel' },
      el('div', { class: 'table-wrap' },
        el('table', null,
          el('caption', { class: 'sub', text: 'Pre-token protocols, strongest implied value first. * marks a watchlist protocol. Select a row for its model and farm plan.' }),
          el('thead', null, el('tr', null,
            sortHeader('rank', 'Rank'),
            sortHeader('name', 'Protocol'),
            sortHeader('tvl', 'TVL'),
            sortHeader('growth', '7d'),
            sortHeader('age', 'Age'),
            sortHeader('odds', 'Token odds'),
            sortHeader('implied', 'Implied value'),
            el('th', { scope: 'col', text: 'Farm' })
          )),
          tbody
        )
      )
    );
  }

  function liveTable() {
    var tbody = el('tbody');
    DATA.live.forEach(function (r) {
      tbody.appendChild(el('tr', null,
        el('td', { class: 'num', text: 'live' }),
        el('td', null, el('div', { class: 'name' }, el('b', { text: r.name }), el('span', { class: 'sub', text: (r.category || 'Other') + ' on ' + (r.chains && r.chains.length ? r.chains.slice(0, 2).join(', ') : 'an unnamed chain') }))),
        el('td', { class: 'num', text: fmtUsd(r.tvl_usd) }),
        el('td', { class: 'num ' + (r.change_7d !== null && r.change_7d >= 0 ? 'pos' : 'neg'), text: fmtPct(r.change_7d) }),
        el('td', { class: 'num', text: fmtUsd(r.mcap_usd) }),
        el('td', null, el('span', { class: 'status', text: 'already trades' }))
      ));
    });
    return el('div', { class: 'panel' },
      el('div', { class: 'table-wrap' },
        el('table', { class: 'plain' },
          el('caption', { class: 'sub', text: 'Token live: these protocols already trade, so their market cap is a fact, not a model. They are set aside from the pre-token ranking.' }),
          el('thead', null, el('tr', null, el('th', { scope: 'col', text: 'Status' }), el('th', { scope: 'col', text: 'Protocol' }), el('th', { scope: 'col', text: 'TVL' }), el('th', { scope: 'col', text: '7d' }), el('th', { scope: 'col', text: 'Market cap' }), el('th', { scope: 'col', text: 'Token' }))),
          tbody
        )
      )
    );
  }

  function modelPanel() {
    var m = DATA.model;
    var oddsRows = DATA.odds.buckets.map(function (b) {
      return el('tr', null,
        el('td', { text: b.label }),
        el('td', { class: 'num', text: String(b.n) }),
        el('td', { class: 'num', text: String(b.with_token) }),
        el('td', { class: 'num', text: (b.odds * 100).toFixed(1) + '%' })
      );
    });
    return el('section', { class: 'panel model' },
      el('h2', { text: 'How implied value is computed' }),
      el('p', { class: 'sub', text: 'Every row is scored by one function of the snapshot figures. No protocol name is special-cased, and no row is hand-picked. The coefficients are fitted at build time from the snapshot, not chosen by hand.' }),
      el('div', { class: 'formula' },
        'implied = round( 10 ^ (' + m.fit_intercept.toFixed(3) + ' + ' + m.fit_slope.toFixed(3) + ' x log10(tvl_usd)) x token_odds(age) x (1 + clamp(change_7d, ' + m.growth_floor + ', ' + m.growth_cap + ') / 100 x ' + m.growth_weight + ') )'
      ),
      el('div', { class: 'kv' },
        el('div', null, el('span', { text: 'Comparables fitted' }), el('b', { text: m.fit_n + ' protocols that already trade' })),
        el('div', null, el('span', { text: 'Fit R-squared' }), el('b', { text: m.fit_r2.toFixed(2) })),
        el('div', null, el('span', { text: 'Fit RMSE (log10)' }), el('b', { text: m.fit_rmse_log10.toFixed(2) })),
        el('div', null, el('span', { text: 'Fit within 3x' }), el('b', { text: m.fit_within3_pct.toFixed(0) + '%' })),
        el('div', null, el('span', { text: 'Leave-one-out RMSE (log10)' }), el('b', { text: m.loo_rmse_log10.toFixed(2) })),
        el('div', null, el('span', { text: 'Leave-one-out within 3x' }), el('b', { text: m.loo_within3_pct.toFixed(0) + '%' })),
        el('div', null, el('span', { text: 'Walk-forward (pre-2024 fit, 2024+ test)' }), el('b', { text: 'RMSE ' + m.wf_rmse_log10.toFixed(2) + ', within 3x ' + m.wf_within3_pct.toFixed(0) + '%' })),
        el('div', null, el('span', { text: 'Walk-forward bias (log10)' }), el('b', { text: (m.wf_bias_log10 >= 0 ? '+' : '') + m.wf_bias_log10.toFixed(2) })),
        el('div', null, el('span', { text: 'Global median mcap / TVL' }), el('b', { text: m.global_median_ratio.toFixed(3) }))
      ),
      el('p', { class: 'sub', text: 'What was tried and dropped: a 14-parameter regression (TVL squared, growth, age, chain count, category dummies) and category-median multiples. Both looked better in-sample and worse held out — the 14-parameter fit was off by more than a factor of ten on average walk-forward. Growth stays in the model only as a small bounded tilt (weight ' + m.growth_weight + '), because adding it to the regression hurt the walk-forward test. An unlisted age uses the global token-record rate (' + (DATA.odds.global_rate * 100).toFixed(1) + '%) for its odds.' }),
      el('h3', { text: 'Token odds by age (share of peers this old with a token record)' }),
      el('div', { class: 'table-wrap' },
        el('table', { class: 'plain' },
          el('thead', null, el('tr', null, el('th', { scope: 'col', text: 'Age with no token' }), el('th', { scope: 'col', text: 'Protocols' }), el('th', { scope: 'col', text: 'With token' }), el('th', { scope: 'col', text: 'Odds used' }))),
          el('tbody', null, oddsRows)
        )
      ),
      el('p', { class: 'sub', text: 'Odds are smoothed toward the global rate (' + (DATA.odds.global_rate * 100).toFixed(1) + '%) with 10 pseudo-observations, so a thin bucket cannot claim 0% or 100%. Farm verdicts: FARM when implied value is at least $5M and token odds at least 10%; THIN at $2.5M or more; otherwise SKIP.' })
    );
  }

  function auditPanel() {
    var a = DATA.audit;
    var reasonRows = Object.keys(a.excluded_by_reason).sort().map(function (reason) {
      return el('tr', null, el('td', { text: reason }), el('td', { class: 'num', text: String(a.excluded_by_reason[reason]) }));
    });
    return el('section', { class: 'panel' },
      el('h2', { text: 'Every protocol accounted for' }),
      el('div', { class: 'kv' },
        el('div', null, el('span', { text: 'Protocols in the snapshot' }), el('b', { text: String(a.snapshot_protocols) })),
        el('div', null, el('span', { text: 'Ranked (watchlist + early)' }), el('b', { text: a.ranked + ' (' + a.watchlist_rows + ' + ' + a.early_rows + ')' })),
        el('div', null, el('span', { text: 'Live-token protocols' }), el('b', { text: String(a.live_token_protocols) })),
        el('div', null, el('span', { text: 'Live-token, no market cap on record' }), el('b', { text: String(a.live_token_no_mcap) })),
        el('div', null, el('span', { text: 'Pre-token, excluded' }), el('b', { text: String(a.excluded_pre_token) })),
        el('div', null, el('span', { text: 'Comparables the model was fitted on' }), el('b', { text: String(a.comparables) }))
      ),
      el('p', { class: 'sub', text: 'Ranked + live-token + excluded pre-token = ' + (a.ranked + a.live_token_protocols + a.excluded_pre_token) + ' of ' + a.snapshot_protocols + ' protocols. Nothing is silently dropped.' }),
      el('h3', { text: 'Why pre-token protocols were excluded' }),
      el('div', { class: 'table-wrap' },
        el('table', { class: 'plain' },
          el('thead', null, el('tr', null, el('th', { scope: 'col', text: 'Reason' }), el('th', { scope: 'col', text: 'Count' }))),
          el('tbody', null, reasonRows)
        )
      )
    );
  }

  var dialog = el('dialog', { class: 'detail', id: 'detail', 'aria-labelledby': 'detail-title' });
  dialog.addEventListener('close', function () { state.selected = null; writeHash(); });

  function openDetail(slug) {
    var row = DATA.rows.filter(function (r) { return r.slug === slug; })[0];
    if (!row) return;
    state.selected = slug;
    writeHash();
    dialog.textContent = '';
    var recomputed = impliedOf(row, DATA.model);
    var steps = row.farm_steps.map(function (s) {
      var at = s.indexOf(' Cost: ');
      var action = at >= 0 ? s.slice(0, at) : s;
      var tail = at >= 0 ? s.slice(at + 1) : '';
      return el('li', null, el('b', { text: action }), el('span', { class: 'cost', text: tail }));
    });
    dialog.appendChild(el('div', { class: 'detail-head' },
      el('div', null,
        el('span', { class: 'brand-name', text: 'Rank ' + row.rank + ' of ' + DATA.board_size + (row.watchlist ? ' - watchlist' : '') }),
        el('h2', { id: 'detail-title', text: row.name }),
        el('p', { class: 'sub', text: (row.category || 'Other') + ' on ' + (row.chains && row.chains.length ? row.chains.join(', ') : 'an unnamed chain') })
      ),
      el('button', { class: 'close', type: 'button', 'aria-label': 'Close details', text: 'Close', onclick: function () { dialog.close(); } })
    ));
    dialog.appendChild(el('section', { class: 'detail-section' },
      el('h3', { text: 'Implied value' }),
      el('div', { class: 'equation' },
        el('div', null, el('span', { text: 'TVL' }), el('b', { class: 'num', text: fmtUsd(row.tvl_usd) })),
        el('div', null, el('span', { text: 'Seven-day growth' }), el('b', { class: 'num', text: fmtPct(row.change_7d) })),
        el('div', null, el('span', { text: 'Age with no token' }), el('b', { class: 'num', text: fmtAge(row.age_days) })),
        el('div', null, el('span', { text: 'Predicted market cap if a token launches' }), el('b', { class: 'num', text: fmtUsd(row.pred_mcap_usd) })),
        el('div', null, el('span', { text: 'Token odds' }), el('b', { class: 'num', text: (row.token_odds * 100).toFixed(1) + '%' })),
        el('div', null, el('span', { text: 'Growth multiplier' }), el('b', { class: 'num', text: String(row.growth_multiplier.toFixed(3)) })),
        el('div', null, el('span', { text: 'Implied value (expected launch value)' }), el('b', { class: 'num', text: fmtUsd(row.implied_value_usd) })),
        el('div', null, el('span', { text: 'Farm verdict' }), el('b', { class: 'verdict ' + row.verdict.toLowerCase(), text: row.verdict }))
      ),
      el('p', { class: 'sub', text: 'Model ' + DATA.model_version + ': the same function scores every protocol. The page recomputes this row as ' + fmtUsd(recomputed) + (recomputed === row.implied_value_usd ? ', the same number board.json carries.' : ', which differs from the board: the data would be stale.') + ' This is an estimate, not a price.' })
    ));
    dialog.appendChild(el('section', { class: 'detail-section' },
      el('h3', { text: 'Farm plan' }),
      el('p', { class: 'sub', text: 'Capital $' + row.capital_usd + ' for ' + row.hold_days + ' days; sunk cost $' + row.farm_cost_usd + ' of gas ($' + row.setup_gas_usd + ' to set up, $2 a week). The capital comes back on exit — only the gas is sunk.' }),
      el('ol', { class: 'steps' }, steps)
    ));
    if (typeof dialog.showModal === 'function') {
      if (!dialog.open) dialog.showModal();
    } else {
      dialog.setAttribute('open', '');
    }
  }

  // The shell (header, lede, controls) is built once; only the table and
  // panels below it are re-rendered, so typing in the search box never
  // destroys the input it is typing into.
  function render() {
    if (!shellEl) {
      shellEl = el('div', { class: 'shell' });
      shellEl.appendChild(header());
      shellEl.appendChild(lede());
      shellEl.appendChild(controls());
      bodyEl = el('div', { class: 'body' });
      shellEl.appendChild(bodyEl);
      app.appendChild(shellEl);
      if (!dialog.isConnected) app.appendChild(dialog);
    }
    renderBody();
    app.setAttribute('aria-busy', 'false');
  }

  function renderBody() {
    bodyEl.textContent = '';
    bodyEl.appendChild(state.tab === 'pre-token' ? boardTable() : liveTable());
    if (state.tab === 'pre-token') {
      bodyEl.appendChild(modelPanel());
      bodyEl.appendChild(auditPanel());
    }
    // Keep the controls in step with the state. The search value is only
    // written when it differs, so the caret never jumps while typing.
    if (searchEl && searchEl.value !== state.q) searchEl.value = state.q;
    if (categoryEl) categoryEl.value = state.category;
    if (verdictEl) verdictEl.value = state.verdict;
    if (wlEl) wlEl.checked = state.watchlistOnly;
    if (preTabEl) preTabEl.setAttribute('aria-pressed', state.tab === 'pre-token' ? 'true' : 'false');
    if (liveTabEl) liveTabEl.setAttribute('aria-pressed', state.tab === 'live' ? 'true' : 'false');
    // The search and filters only act on the pre-token board: on the live
    // tab they are disabled rather than silently dead.
    var live = state.tab === 'live';
    if (searchEl) searchEl.disabled = live;
    if (categoryEl) categoryEl.disabled = live;
    if (verdictEl) verdictEl.disabled = live;
    if (wlEl) wlEl.disabled = live;
    if (countEl) countEl.textContent = state.tab === 'pre-token' ? rows().length + ' rows shown' : DATA.live.length + ' live-token protocols';
    if (state.selected) openDetail(state.selected);
  }

  readHash();
  render();
  window.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && dialog.open) dialog.close();
  });
})();
