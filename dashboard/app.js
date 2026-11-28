// Token Radar dashboard — plain script, no framework, no network.
//
// Renders window.RADAR (written by main.ts as data.js): the ranked board of
// pre-token protocols, the live-token comparables, the method, and a detail
// view per protocol with its implied-value breakdown and farm plan. Every
// number on the page comes from the snapshot data; the detail view recomputes
// each row from the snapshot inputs and says whether it matches the board.
//
// The page is a radar console: dark panels, phosphor-green accents, monospace
// numbers. All styling lives in app.css; this file only builds the DOM and
// wires the controls (search, category filter, Pre-token / Live tabs, sorting,
// and the #q / #category / #p hash views).
(() => {
  "use strict";

  /** Shorthand for document.getElementById. */
  const el = (id) => document.getElementById(id);
  const data = window.RADAR;
  if (!data) {
    const status = el("data-status");
    status.textContent = "The local radar snapshot could not be loaded.";
    status.hidden = false;
    return;
  }

  const model = data.model;
  const intFmt = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });
  const decFmt = new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 });
  const nameCmp = new Intl.Collator("en", { sensitivity: "base", numeric: true });
  const DAY_MS = 86400000;

  /** Build an element, optionally classed and filled with text. */
  function tag(name, cls, text) {
    const node = document.createElement(name);
    if (cls) node.className = cls;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  /** $2,753,981,495, or — when the value is missing. */
  function fmtMoney(value) {
    return Number.isFinite(value) ? `$${intFmt.format(value)}` : "—";
  }

  /** $367.72M / $2.75B / $13.86M, or the full dollars under $1K. */
  function fmtCompact(value) {
    if (!Number.isFinite(value)) return "—";
    const size = Math.abs(value);
    if (size >= 1e12) return `$${decFmt.format(value / 1e12)}T`;
    if (size >= 1e9) return `$${decFmt.format(value / 1e9)}B`;
    if (size >= 1e6) return `$${decFmt.format(value / 1e6)}M`;
    if (size >= 1e3) return `$${decFmt.format(value / 1e3)}K`;
    return fmtMoney(value);
  }

  /** +5.65% / −2.19% / 0%, or — when the value is missing. */
  function fmtPct(value) {
    if (!Number.isFinite(value)) return "—";
    if (value > 0) return `+${decFmt.format(value)}%`;
    if (value < 0) return `−${decFmt.format(-value)}%`;
    return "0%";
  }

  /** A multiplier at four decimals, with the × suffix. */
  function fmtTimes(value) {
    return Number.isFinite(value) ? `${value.toFixed(4)}×` : "—";
  }

  /** Keep a number inside [low, high]. */
  function clampNum(value, low, high) {
    return Math.min(high, Math.max(low, value));
  }

  /** The CSS class for a change: up is green, down is red, flat is muted. */
  function toneOf(value) {
    if (value > 0) return "positive";
    if (value < 0) return "negative";
    return "neutral";
  }

  /** Whole days from a YYYY-MM-DD date to the snapshot date, or null. */
  function daysFrom(listedAt) {
    if (typeof listedAt !== "string") return NaN;
    const stamp = Date.parse(listedAt.length === 10 ? `${listedAt}T00:00:00Z` : listedAt);
    const snap = Date.parse(`${data.as_of}T00:00:00Z`);
    if (!Number.isFinite(stamp) || !Number.isFinite(snap)) return NaN;
    return Math.floor((snap - stamp) / DAY_MS);
  }

  /** A row's age in days: the listed date, else the row's own age_days, else null. */
  function ageOf(row) {
    const fromDate = daysFrom(row.listed_at);
    if (Number.isFinite(fromDate)) return fromDate;
    return Number.isFinite(row.age_days) ? row.age_days : null;
  }

  /**
   * The comparables, keyed by category: the dashboard trusts the multiples the
   * model wrote into data.js (median, multiple used, source, live count), and
   * keeps them for the method table and the detail views.
   */
  const comparables = new Map(data.multiples.map((entry) => [entry.category, entry]));

  /**
   * One prepared row for the table: the snapshot row plus the age in days, the
   * change (null stays null), the chains, the value the column sorts and bars
   * by (implied value pre-token, market cap live), and a lowercase search haystack.
   */
  function prepare(row, isLive) {
    const age = ageOf(row);
    const change = Number.isFinite(row.change_7d) ? row.change_7d : null;
    const chains = Array.isArray(row.chains) ? row.chains : [];
    const prepared = {
      ...row,
      isLive,
      age,
      change,
      chains,
      searchText: [row.name, row.category, ...chains].join(" ").toLowerCase(),
    };
    if (isLive) {
      prepared.rank = null;
      prepared.value = row.mcap_usd;
      return prepared;
    }
    const growth = 1 + clampNum(change ?? 0, model.growth_floor, model.growth_cap) / 100 * model.growth_weight;
    const maturity = model.maturity_floor + Math.min(age ?? model.unknown_age_days, model.maturity_days) / model.maturity_days * model.maturity_range;
    prepared.growth = growth;
    prepared.maturity = maturity;
    prepared.value = row.implied_value_usd;
    return prepared;
  }

  const preRows = data.rows.map((row) => prepare(row, false));
  const liveRows = data.live.map((row) => prepare(row, true));
  const bySlug = new Map([...liveRows, ...preRows].map((row) => [row.slug, row]));
  const largest = {
    pre: preRows.reduce((top, row) => Math.max(top, row.value || 0), 0),
    live: liveRows.reduce((top, row) => Math.max(top, row.value || 0), 0),
  };

  /** All categories the filter offers: board plus live, sorted by name. */
  const allCategories = [...new Set([
    ...preRows.map((row) => row.category),
    ...liveRows.map((row) => row.category),
  ])].sort(nameCmp.compare);

  // ---- header, lede, stats, method, comparables ---------------------------

  function renderIntro() {
    el("snapshot").textContent = `Snapshot ${data.as_of} · DefiLlama protocol index`;
    el("model-label").textContent = `${data.model_version} model`;
    el("headline").append(
      tag("span", "headline-number", intFmt.format(data.watchlist_size)),
      " watchlist protocols, ranked by implied value",
    );
    el("coverage").textContent =
      `The watchlist is the ${fmtCompact(data.floor_usd)} TVL floor; the early radar adds ${intFmt.format(data.early_size)} pre-token protocols below it.`;
    const atFloor = preRows.filter((row) => row.tvl_usd >= data.floor_usd).length;
    el("stat-watch").textContent = `${intFmt.format(atFloor)}/${intFmt.format(data.watchlist_size)}`;
    el("stat-board").textContent = intFmt.format(data.board_size);
    el("stat-early").textContent = intFmt.format(data.early_size);
    el("stat-live").textContent = intFmt.format(data.live_size);

    for (const name of allCategories) el("category").add(new Option(name, name));

    el("method-multiple").textContent =
      `Category median of live market cap ÷ TVL when ${model.min_live_n} or more live protocols are counted, otherwise the overall median ${model.overall_multiple}×; the multiple used stays inside [${model.multiple_floor}, ${model.multiple_cap}].`;
    el("method-growth").textContent =
      `1 + clamp(7-day TVL change, ${model.growth_floor}, ${model.growth_cap}) ÷ 100 × ${model.growth_weight}; a missing change counts as 0%.`;
    el("method-maturity").textContent =
      `${model.maturity_floor} + min(age in days, ${model.maturity_days}) ÷ ${model.maturity_days} × ${model.maturity_range}; an unknown age counts as ${model.unknown_age_days} days.`;

    const fragment = document.createDocumentFragment();
    for (const entry of data.multiples) {
      const tr = tag("tr");
      const heading = tag("th", "", entry.category);
      heading.scope = "row";
      const used = tag("td", "", `${entry.applied}×`);
      if (entry.source === "overall") used.append(tag("span", "multiple-source", "overall"));
      tr.append(
        heading,
        tag("td", "", intFmt.format(entry.live_n)),
        tag("td", "", entry.median === null ? "—" : `${entry.median}×`),
        used,
      );
      fragment.append(tr);
    }
    el("comparable-rows").append(fragment);
  }

  // ---- farm plan ------------------------------------------------------------

  /**
   * The six farm steps for a protocol, from the same derivation that scores
   * board.json: the stake follows the TVL, the hold follows the age, and the
   * core action follows the category's keywords, first match wins.
   */
  function buildPlan(row) {
    const chain = row.chains[0] || "its main chain";
    let stake = 50;
    if (row.tvl_usd >= 5e9) stake = 250;
    else if (row.tvl_usd >= 1e9) stake = 150;
    else if (row.tvl_usd >= 1e8) stake = 100;
    let hold = 30;
    if (row.age !== null && row.age < 180) hold = 60;
    else if (row.age !== null && row.age < 365) hold = 45;

    const cash = `$${stake}`;
    const kind = row.category.toLowerCase();
    const actions = [
      [/lend|cdp|collateral/, `Supply ${cash} of USDC to ${row.name} on ${chain} and keep the position open.`],
      [/dex|yield|leveraged farm/, `Provide ${cash} of liquidity to ${row.name}'s main pool on ${chain} and keep the position open.`],
      [/bridge/, `Bridge ${cash} of USDC to ${chain} through ${row.name} and use the bridged funds in its app.`],
      [/staking|restak/, `Stake ${cash} of the chain's staking asset through ${row.name} and keep the receipt.`],
      [/perpetual|derivative/, `Deposit ${cash} of USDC as margin on ${row.name} and open one small hedge.`],
      [/prediction/, `Fund ${cash} and place one market position on ${row.name}.`],
      [/curator|allocator/, `Deposit ${cash} into a ${row.name} vault on ${chain} and keep the shares.`],
      [/stable/, `Mint or deposit ${cash} of the stable asset through ${row.name} on ${chain}.`],
      [/rwa/, `Mint ${cash} of the protocol's yield asset on ${chain} and hold it.`],
      [/insurance/, `Buy ${cash} of cover from ${row.name} on ${chain} and keep the policy.`],
    ];
    let core = `Deposit ${cash} of USDC into ${row.name} on ${chain} and keep the position open.`;
    for (const [pattern, text] of actions) {
      if (pattern.test(kind)) {
        core = text;
        break;
      }
    }

    return [
      {
        action: "Use a fresh wallet that holds only the funds you plan to farm, and keep its seed phrase offline.",
        cost: "under $3 of gas for the first transaction",
        time: "5 minutes",
      },
      { action: core, cost: `${cash} of capital and about $${stake >= 150 ? 8 : 4} of gas`, time: "15 minutes to set up" },
      {
        action: "Make one qualifying action each week, such as a deposit, a borrow, a swap or a vote.",
        cost: "about $2 of gas a week",
        time: "10 minutes a week",
      },
      {
        action: `Hold the position for at least ${hold} days so the activity is counted in more than one snapshot.`,
        cost: `the ${cash} stays in the position`,
        time: `${hold} days`,
      },
      {
        action: "Before you withdraw, open the protocol's own points or rewards page and claim only from the link it publishes.",
        cost: "no fee to check, and never pay to claim",
        time: "10 minutes",
      },
      {
        action: "Write the wallet, the dates and every transaction in a farm log so you can repeat the position or unwind it.",
        cost: "nothing but the log",
        time: "5 minutes",
      },
    ];
  }

  // ---- board ---------------------------------------------------------------

  const boardEl = el("board");
  const rowsEl = el("board-rows");
  const scrollEl = el("board-scroll");
  const queryEl = el("query");
  const categoryEl = el("category");
  const tabButtons = [...document.querySelectorAll("[data-view]")];
  const sortHeaders = [...document.querySelectorAll("[data-sort]")];
  const detailEl = el("detail");

  const SORT_FIELDS = { rank: "rank", name: "name", tvl: "tvl_usd", growth: "change", age: "age", value: "value" };
  const SORT_DEFAULTS = { rank: 1, name: 1, tvl: -1, growth: -1, age: -1, value: -1 };
  const sorts = {
    pre: { key: "rank", direction: 1 },
    live: { key: "value", direction: -1 },
  };
  const state = { view: "pre", openRow: null, lastFocus: null, lastFilter: null };

  /** Compare two rows under the current view's sort, rank then name on ties. */
  function compareRows(a, b) {
    const sort = sorts[state.view];
    const field = SORT_FIELDS[sort.key];
    const left = a[field];
    const right = b[field];
    const leftMissing = left === null || left === undefined;
    const rightMissing = right === null || right === undefined;
    if (leftMissing || rightMissing) {
      if (!leftMissing) return -1;
      if (!rightMissing) return 1;
    } else {
      const diff = sort.key === "name" ? nameCmp.compare(left, right) : left - right;
      if (diff !== 0) return diff * sort.direction;
    }
    return (a.rank ?? 0) - (b.rank ?? 0) || nameCmp.compare(a.name, b.name);
  }

  /** One table row: rank, protocol, TVL, 7d, age, implied value with bar, token. */
  function buildRow(row) {
    const tr = tag("tr");
    tr.tabIndex = 0;
    tr.setAttribute("aria-haspopup", "dialog");

    const who = [row.category, ...row.chains].filter(Boolean).join(" · ");
    const protocolCell = tag("td", "protocol-cell");
    const meta = tag("span", "protocol-meta", who);
    meta.title = who;
    protocolCell.append(tag("span", "protocol-name", row.name), meta);

    const valueCell = tag("td", "value-cell");
    const display = tag("div", "value-display");
    const label = tag("span", "", fmtCompact(row.value));
    label.title = fmtMoney(row.value);
    const track = tag("span", "value-track");
    const fill = tag("span", "value-fill");
    const top = largest[state.view];
    fill.style.width = `${top > 0 ? clampNum(((row.value ?? 0) / top) * 100, 0, 100) : 0}%`;
    track.setAttribute("aria-hidden", "true");
    track.append(fill);
    display.append(label, track);
    valueCell.append(display);

    const tvlCell = tag("td", "number-cell tvl-cell", fmtCompact(row.tvl_usd));
    tvlCell.title = fmtMoney(row.tvl_usd);
    const tokenCell = tag("td", "token-cell");
    tokenCell.append(tag("span", row.isLive ? "token-label is-live" : "token-label", row.isLive ? "live token" : "no token"));

    tr.append(
      tag("td", "rank-cell", row.isLive ? "—" : intFmt.format(row.rank)),
      protocolCell,
      tvlCell,
      tag("td", `number-cell growth-cell ${toneOf(row.change)}`, fmtPct(row.change)),
      tag("td", "number-cell age-cell", row.age === null ? "—" : `${intFmt.format(row.age)}d`),
      valueCell,
      tokenCell,
    );

    tr.addEventListener("click", () => openDetail(row, tr));
    tr.addEventListener("keydown", (event) => {
      if (event.key !== "Enter" && event.key !== " ") return;
      event.preventDefault();
      openDetail(row, tr);
    });
    return tr;
  }

  /** Re-render the board for the current view, filters and sort. */
  function renderBoard() {
    const isLive = state.view === "live";
    const source = isLive ? liveRows : preRows;
    const terms = queryEl.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const picked = categoryEl.value;
    const shown = source
      .filter((row) => (!picked || row.category === picked) && terms.every((term) => row.searchText.includes(term)))
      .sort(compareRows);

    for (const tab of tabButtons) tab.setAttribute("aria-pressed", String(tab.dataset.view === state.view));
    el("board-caption").textContent = isLive ? "Live-token protocol comparables" : "Pre-token protocol rankings";
    el("value-heading").textContent = isLive ? "Market cap" : "Implied value";

    for (const header of sortHeaders) {
      const key = header.dataset.sort;
      const sort = sorts[state.view];
      const active = sort.key === key;
      const off = isLive && (key === "rank" || key === "age");
      const button = header.querySelector("button");
      button.disabled = off;
      button.querySelector("[aria-hidden]").textContent = active ? (sort.direction === 1 ? "↑" : "↓") : (off ? "" : "↕");
      if (active) header.setAttribute("aria-sort", sort.direction === 1 ? "ascending" : "descending");
      else header.removeAttribute("aria-sort");
    }

    const fragment = document.createDocumentFragment();
    for (const row of shown) fragment.append(buildRow(row));
    rowsEl.replaceChildren(fragment);
    scrollEl.scrollTop = 0;

    const filtering = Boolean(picked || terms.length);
    el("empty-state").hidden = shown.length > 0;
    el("empty-message").textContent = filtering ? "No protocols match these filters." : "No protocols in this view.";
    el("clear-filters").hidden = !filtering || shown.length > 0;
    el("row-count").textContent = filtering
      ? `${intFmt.format(shown.length)} of ${intFmt.format(source.length)} rows`
      : `${intFmt.format(shown.length)} ${shown.length === 1 ? "row" : "rows"}`;
  }

  // ---- hash views ------------------------------------------------------------

  function readHash() {
    return new URLSearchParams(location.hash.slice(1));
  }

  function writeHash(params, push) {
    const fragment = params.toString();
    const url = `${location.pathname}${location.search}${fragment ? `#${fragment}` : ""}`;
    if (push) history.pushState(null, "", url);
    else history.replaceState(null, "", url);
  }

  /** Apply #q / #category to the controls, re-rendering only on a change. */
  function syncFilters(params) {
    const text = params.get("q") ?? "";
    const picked = params.get("category") ?? "";
    queryEl.value = text;
    const extra = categoryEl.querySelector("[data-hash-option]");
    if (extra && extra.value !== picked) extra.remove();
    if (picked && !allCategories.includes(picked) && !categoryEl.querySelector("[data-hash-option]")) {
      const option = new Option(picked, picked);
      option.dataset.hashOption = "";
      categoryEl.add(option);
    }
    categoryEl.value = picked;

    if (state.lastFilter?.text !== text || state.lastFilter?.picked !== picked) {
      state.lastFilter = { text, picked };
      renderBoard();
    }
  }

  /** Push the controls into the hash, then apply it. */
  function updateHash() {
    const params = readHash();
    if (queryEl.value) params.set("q", queryEl.value);
    else params.delete("q");
    if (categoryEl.value) params.set("category", categoryEl.value);
    else params.delete("category");
    writeHash(params, false);
    syncFilters(params);
  }

  // ---- detail dialog ---------------------------------------------------------

  /** One breakdown cell: label, value, small note, optional highlight. */
  function metric(label, value, note, cls) {
    const group = tag("div", cls);
    const amount = tag("dd", "", value);
    if (note) amount.append(tag("small", "", note));
    group.append(tag("dt", "", label), amount);
    return group;
  }

  /** The implied-value breakdown (pre-token) or the live comparable. */
  function renderBreakdown(row) {
    const grid = el("breakdown");
    const equation = el("detail-equation");
    const check = el("detail-check");
    const tvl = metric("TVL", fmtMoney(row.tvl_usd), "DefiLlama snapshot");
    equation.hidden = row.isLive;
    check.hidden = row.isLive;

    if (row.isLive) {
      el("breakdown-title").textContent = "Live-token comparable";
      grid.replaceChildren(
        tvl,
        metric("Market cap", fmtMoney(row.value), "DefiLlama snapshot", "result"),
        metric("Market cap ÷ TVL", fmtTimes(row.multiple)),
        metric("Seven-day TVL change", fmtPct(row.change)),
        metric("Age", row.age === null ? "Unknown" : `${intFmt.format(row.age)} days`),
      );
      return;
    }

    el("breakdown-title").textContent = "Implied-value breakdown";
    const entry = comparables.get(row.category);
    const count = entry?.live_n ?? 0;
    const plural = count === 1 ? "comparable" : "comparables";
    let sourceNote = entry?.source === "category"
      ? `${row.category} median · ${count} live ${plural}`
      : `Overall median · ${count} in category`;
    const selected = entry?.median ?? model.overall_multiple;
    if (entry && entry.applied !== selected) sourceNote += ` · bounded from ${selected.toFixed(4)}×`;

    grid.replaceChildren(
      tvl,
      metric("Category multiple", fmtTimes(row.multiple), sourceNote),
      metric(
        "Seven-day TVL change",
        row.change === null ? "Unavailable" : `${row.change > 0 ? "+" : ""}${row.change}%`,
        `${row.growth.toFixed(4)}x growth factor${row.change === null ? " · 0% used" : ""}`,
      ),
      metric(
        "Age",
        row.age === null ? "Unknown" : `${intFmt.format(row.age)} days`,
        `${row.maturity.toFixed(4)}x maturity factor${row.age === null ? ` · ${model.unknown_age_days} days used` : ""}`,
      ),
      metric("Implied value", fmtMoney(row.value), "Rounded to the nearest dollar", "result"),
    );
    equation.textContent =
      `round(${fmtMoney(row.tvl_usd)} × ${row.multiple.toFixed(4)} × ${row.growth.toFixed(4)} × ${row.maturity.toFixed(4)}) = ${fmtMoney(row.value)}`;
    const recomputed = Math.round(row.tvl_usd * row.multiple * row.growth * row.maturity);
    check.textContent = recomputed === row.value
      ? `Recomputed here from the snapshot inputs: the result matches the board's ${fmtCompact(row.value)}.`
      : `Recomputed here from the snapshot inputs: ${fmtMoney(recomputed)}, against the board's ${fmtMoney(row.value)}.`;
  }

  /** Fill the dialog for a protocol: header, breakdown, farm plan. */
  function renderDetail(row) {
    el("detail-rank").textContent = row.isLive
      ? "Live token"
      : `Rank ${intFmt.format(row.rank)} of ${intFmt.format(data.board_size)}`;
    el("detail-title").textContent = row.name;
    el("detail-meta").textContent = [row.category, ...row.chains].filter(Boolean).join(" · ");
    renderBreakdown(row);

    const steps = document.createDocumentFragment();
    for (const step of buildPlan(row)) {
      const item = tag("li", "", step.action);
      const meta = tag("span", "step-meta");
      meta.append(tag("strong", "", "Cost:"), ` ${step.cost} `, tag("strong", "", "Time:"), ` ${step.time}`);
      item.append(meta);
      steps.append(item);
    }
    el("farm-steps").replaceChildren(steps);
  }

  function showDetail(row) {
    if (state.openRow === row && detailEl.open) return;
    state.openRow = row;
    renderDetail(row);
    if (!detailEl.open) detailEl.showModal();
    detailEl.scrollTop = 0;
    el("close-detail").focus();
  }

  function openDetail(row, rowEl) {
    state.lastFocus = rowEl;
    const params = readHash();
    params.set("p", row.slug);
    writeHash(params, true);
    showDetail(row);
  }

  function closeDetail() {
    if (detailEl.open) detailEl.close();
    state.openRow = null;
    const target = state.lastFocus?.isConnected ? state.lastFocus : boardEl;
    target.focus({ preventScroll: true });
    state.lastFocus = null;
  }

  function dismissDetail() {
    const params = readHash();
    params.delete("p");
    writeHash(params, false);
    closeDetail();
  }

  /** Apply the whole hash: filters, then the #p detail view. */
  function syncLocation() {
    const params = readHash();
    syncFilters(params);
    const slug = params.get("p");
    const row = slug ? bySlug.get(slug) : null;
    if (row) showDetail(row);
    else if (detailEl.open) closeDetail();
  }

  // ---- wiring ---------------------------------------------------------------

  queryEl.addEventListener("input", updateHash);
  categoryEl.addEventListener("change", updateHash);
  el("clear-filters").addEventListener("click", () => {
    queryEl.value = "";
    categoryEl.value = "";
    updateHash();
    queryEl.focus();
  });

  for (const tab of tabButtons) {
    tab.addEventListener("click", () => {
      if (state.view === tab.dataset.view) return;
      state.view = tab.dataset.view;
      renderBoard();
    });
  }

  for (const header of sortHeaders) {
    header.querySelector("button").addEventListener("click", () => {
      const key = header.dataset.sort;
      const current = sorts[state.view];
      sorts[state.view] = {
        key,
        direction: current.key === key ? -current.direction : SORT_DEFAULTS[key],
      };
      renderBoard();
    });
  }

  document.querySelector(".skip-link").addEventListener("click", (event) => {
    event.preventDefault();
    boardEl.focus();
  });

  el("close-detail").addEventListener("click", dismissDetail);
  detailEl.addEventListener("cancel", (event) => {
    event.preventDefault();
    dismissDetail();
  });
  window.addEventListener("hashchange", syncLocation);
  window.addEventListener("popstate", syncLocation);

  renderIntro();
  syncLocation();
})();
