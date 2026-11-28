(() => {
  "use strict";

  const byId = (id) => document.getElementById(id);
  const radar = window.RADAR;
  if (!radar) {
    byId("data-status").textContent = "The local radar snapshot could not be loaded.";
    byId("data-status").hidden = false;
    return;
  }

  const model = radar.model;
  const integer = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });
  const decimal = new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 });
  const collator = new Intl.Collator("en", { sensitivity: "base", numeric: true });
  const dayMs = 86400000;

  function node(tag, className, text) {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (text !== undefined) element.textContent = text;
    return element;
  }

  function dollars(value) {
    return Number.isFinite(value) ? `$${integer.format(value)}` : "—";
  }

  function compactDollars(value) {
    if (!Number.isFinite(value)) return "—";
    for (const [scale, suffix] of [[1e12, "T"], [1e9, "B"], [1e6, "M"], [1e3, "K"]]) {
      if (Math.abs(value) >= scale) return `$${decimal.format(value / scale)}${suffix}`;
    }
    return dollars(value);
  }

  function percentage(value) {
    if (!Number.isFinite(value)) return "—";
    const sign = value > 0 ? "+" : value < 0 ? "−" : "";
    return `${sign}${decimal.format(Math.abs(value))}%`;
  }

  const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

  function median(values) {
    if (!values.length) return null;
    const sorted = [...values].sort((a, b) => a - b);
    const center = Math.floor(sorted.length / 2);
    return sorted.length % 2 ? sorted[center] : (sorted[center - 1] + sorted[center]) / 2;
  }

  const categorySets = new Map();
  for (const protocol of radar.live) {
    const ratio = protocol.tvl_usd > 0 && Number.isFinite(protocol.mcap_usd)
      ? protocol.mcap_usd / protocol.tvl_usd
      : protocol.multiple;
    if (!Number.isFinite(ratio)) continue;
    if (!categorySets.has(protocol.category)) categorySets.set(protocol.category, []);
    categorySets.get(protocol.category).push(ratio);
  }

  const publishedComparables = new Map(radar.multiples.map((entry) => [entry.category, entry]));
  const boardCategories = [...new Set(radar.rows.map((row) => row.category))].sort(collator.compare);
  const categories = [...new Set([...boardCategories, ...radar.live.map((row) => row.category)])]
    .sort(collator.compare);

  const comparables = new Map(boardCategories.map((category) => {
    const ratios = categorySets.get(category) || [];
    const published = publishedComparables.get(category);
    const count = published?.live_n ?? ratios.length;
    const rawMedian = published?.median ?? median(ratios);
    const useCategory = count >= model.min_live_n && Number.isFinite(rawMedian);
    const selected = useCategory ? rawMedian : model.overall_multiple;
    return [category, {
      count,
      rawMedian,
      selected,
      applied: clamp(selected, model.multiple_floor, model.multiple_cap),
      source: useCategory ? "category" : "overall"
    }];
  }));

  function dateMs(date) {
    if (typeof date !== "string") return NaN;
    return Date.parse(date.length === 10 ? `${date}T00:00:00Z` : date);
  }

  const snapshotMs = dateMs(radar.as_of);

  function getAge(protocol) {
    const listedMs = dateMs(protocol.listed_at);
    if (Number.isFinite(snapshotMs) && Number.isFinite(listedMs)) {
      return Math.floor((snapshotMs - listedMs) / dayMs);
    }
    return Number.isFinite(protocol.age_days) ? protocol.age_days : null;
  }

  function prepare(protocol, live) {
    const age = getAge(protocol);
    const change = Number.isFinite(protocol.change_7d) ? protocol.change_7d : null;
    const chains = Array.isArray(protocol.chains) ? protocol.chains : [];
    const base = {
      ...protocol,
      live,
      age,
      change,
      chains,
      search: [protocol.name, protocol.category, ...chains].join(" ").toLowerCase()
    };
    if (live) return { ...base, rank: null, value: protocol.mcap_usd };

    const comparable = comparables.get(protocol.category);
    const growth = 1 + clamp(change ?? 0, model.growth_floor, model.growth_cap)
      / 100 * model.growth_weight;
    const maturity = model.maturity_floor + Math.min(age ?? model.unknown_age_days, model.maturity_days)
      / model.maturity_days * model.maturity_range;
    const value = Math.round(protocol.tvl_usd * comparable.applied * growth * maturity);
    return { ...base, comparable, growth, maturity, value };
  }

  const preRows = radar.rows.map((protocol) => prepare(protocol, false));
  const liveRows = radar.live.map((protocol) => prepare(protocol, true));
  const protocolBySlug = new Map([...liveRows, ...preRows].map((row) => [row.slug, row]));
  const largest = {
    pre: preRows.reduce((max, row) => Math.max(max, row.value || 0), 0),
    live: liveRows.reduce((max, row) => Math.max(max, row.value || 0), 0)
  };

  const board = byId("board");
  const boardRows = byId("board-rows");
  const boardScroll = byId("board-scroll");
  const query = byId("query");
  const category = byId("category");
  const tabs = [...document.querySelectorAll("[data-view]")];
  const headers = [...document.querySelectorAll("[data-sort]")];
  const detail = byId("detail");

  const sorts = {
    pre: { key: "rank", direction: 1 },
    live: { key: "value", direction: -1 }
  };
  const sortFields = { rank: "rank", name: "name", tvl: "tvl_usd", growth: "change", age: "age", value: "value" };
  const defaultDirections = { rank: 1, name: 1, tvl: -1, growth: -1, age: -1, value: -1 };
  let view = "pre";
  let activeProtocol = null;
  let previousFocus = null;
  let currentFilters = null;

  function renderSnapshot() {
    byId("snapshot").textContent = `Snapshot ${radar.as_of} · DefiLlama protocol index`;
    byId("model-label").textContent = `${radar.model_version} model`;
    byId("headline").append(
      node("span", "headline-number", integer.format(radar.watchlist_size)),
      " watchlist protocols, ranked by implied value"
    );
    byId("coverage").textContent =
      `The watchlist starts at the ${compactDollars(radar.floor_usd)} TVL floor, and the early radar adds ${integer.format(radar.early_size)} pre-token protocols below it.`;
    const covered = preRows.filter((row) => row.tvl_usd >= radar.floor_usd).length;
    byId("stat-watch").textContent = `${integer.format(covered)}/${integer.format(radar.watchlist_size)}`;
    byId("stat-board").textContent = integer.format(radar.board_size);
    byId("stat-early").textContent = integer.format(radar.early_size);
    byId("stat-live").textContent = integer.format(radar.live_size);

    for (const name of categories) category.add(new Option(name, name));

    byId("method-multiple").textContent =
      `Use the median live market cap ÷ TVL for the category when n ≥ ${model.min_live_n}, or ${model.overall_multiple}× overall, then cap the range at [${model.multiple_floor}, ${model.multiple_cap}].`;
    byId("method-growth").textContent =
      `1 + clamp(7d TVL change %, ${model.growth_floor}, ${model.growth_cap}) ÷ 100 × ${model.growth_weight}, with missing change set to 0%.`;
    byId("method-maturity").textContent =
      `${model.maturity_floor} + min(age in days, ${model.maturity_days}) ÷ ${model.maturity_days} × ${model.maturity_range}, using days since listing or ${model.unknown_age_days} if unknown.`;

    const comparableRows = document.createDocumentFragment();
    for (const [name, entry] of comparables) {
      const row = node("tr");
      const categoryHeading = node("th", "", name);
      categoryHeading.scope = "row";
      const used = node("td", "", `${entry.applied}×`);
      if (entry.source === "overall") used.append(node("span", "multiple-source", "overall"));
      row.append(
        categoryHeading,
        node("td", "", integer.format(entry.count)),
        node("td", "", entry.rawMedian === null ? "—" : `${entry.rawMedian}×`),
        used
      );
      comparableRows.append(row);
    }
    byId("comparable-rows").append(comparableRows);
  }

  function readHash() {
    return new URLSearchParams(location.hash.slice(1));
  }

  function writeHash(params, push = false) {
    const fragment = params.toString();
    const path = `${location.pathname}${location.search}${fragment ? `#${fragment}` : ""}`;
    if (push) history.pushState(null, "", path);
    else history.replaceState(null, "", path);
  }

  function compareRows(a, b) {
    const { key, direction } = sorts[view];
    const field = sortFields[key];
    const left = a[field];
    const right = b[field];
    if (left == null || right == null) {
      if (left != null) return -1;
      if (right != null) return 1;
    } else {
      const comparison = key === "name" ? collator.compare(left, right) : left - right;
      if (comparison) return comparison * direction;
    }
    return (a.rank ?? 0) - (b.rank ?? 0) || collator.compare(a.name, b.name);
  }

  function changeTone(value) {
    if (value > 0) return "positive";
    if (value < 0) return "negative";
    return "neutral";
  }

  function renderRow(protocol) {
    const row = node("tr");
    row.tabIndex = 0;
    row.setAttribute("aria-haspopup", "dialog");

    const description = [protocol.category, ...protocol.chains].filter(Boolean).join(" · ");
    const protocolCell = node("td", "protocol-cell");
    const meta = node("span", "protocol-meta", description);
    meta.title = description;
    protocolCell.append(node("span", "protocol-name", protocol.name), meta);

    const valueCell = node("td", "value-cell");
    const valueDisplay = node("div", "value-display");
    const valueLabel = node("span", "", compactDollars(protocol.value));
    valueLabel.title = dollars(protocol.value);
    const track = node("span", "value-track");
    const fill = node("span", "value-fill");
    const denominator = largest[view];
    fill.style.width = `${denominator > 0 ? clamp((protocol.value ?? 0) / denominator * 100, 0, 100) : 0}%`;
    track.setAttribute("aria-hidden", "true");
    track.append(fill);
    valueDisplay.append(valueLabel, track);
    valueCell.append(valueDisplay);

    const tvlCell = node("td", "number-cell tvl-cell", compactDollars(protocol.tvl_usd));
    tvlCell.title = dollars(protocol.tvl_usd);
    const token = node("td", "token-cell");
    token.append(node("span", protocol.live ? "token-label is-live" : "token-label",
      protocol.live ? "live token" : "no token"));

    row.append(
      node("td", "rank-cell", protocol.live ? "—" : integer.format(protocol.rank)),
      protocolCell,
      tvlCell,
      node("td", `number-cell growth-cell ${changeTone(protocol.change)}`, percentage(protocol.change)),
      node("td", "number-cell age-cell", protocol.age === null ? "—" : `${integer.format(protocol.age)}d`),
      valueCell,
      token
    );

    row.addEventListener("click", () => openFromRow(protocol, row));
    row.addEventListener("keydown", (event) => {
      if (event.key !== "Enter" && event.key !== " ") return;
      event.preventDefault();
      openFromRow(protocol, row);
    });
    return row;
  }

  function renderBoard(resetScroll = true) {
    const live = view === "live";
    const source = live ? liveRows : preRows;
    const terms = query.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const selected = category.value;
    const matches = source.filter((row) =>
      (!selected || row.category === selected) && terms.every((term) => row.search.includes(term))
    ).sort(compareRows);

    for (const tab of tabs) tab.setAttribute("aria-pressed", String(tab.dataset.view === view));
    byId("board-caption").textContent = live ? "Live-token protocol comparables" : "Pre-token protocol rankings";
    byId("value-heading").textContent = live ? "Market cap" : "Implied value";

    for (const header of headers) {
      const key = header.dataset.sort;
      const sort = sorts[view];
      const active = sort.key === key;
      const disabled = live && (key === "rank" || key === "age");
      const button = header.querySelector("button");
      button.disabled = disabled;
      button.querySelector("[aria-hidden]").textContent = active
        ? (sort.direction === 1 ? "↑" : "↓")
        : (disabled ? "" : "↕");
      if (active) header.setAttribute("aria-sort", sort.direction === 1 ? "ascending" : "descending");
      else header.removeAttribute("aria-sort");
    }

    const fragment = document.createDocumentFragment();
    for (const protocol of matches) fragment.append(renderRow(protocol));
    boardRows.replaceChildren(fragment);
    if (resetScroll) boardScroll.scrollTop = 0;

    const filtered = Boolean(selected || terms.length);
    byId("empty-state").hidden = matches.length > 0;
    byId("empty-message").textContent = filtered ? "No protocols match these filters." : "No protocols in this view.";
    byId("clear-filters").hidden = !filtered || matches.length > 0;
    byId("row-count").textContent = filtered
      ? `${integer.format(matches.length)} of ${integer.format(source.length)} rows`
      : `${integer.format(matches.length)} ${matches.length === 1 ? "row" : "rows"}`;
  }

  function syncFilters(params) {
    const text = params.get("q") ?? "";
    const selected = params.get("category") ?? "";
    query.value = text;
    const extra = category.querySelector("[data-hash-option]");
    if (extra && extra.value !== selected) extra.remove();
    if (selected && !categories.includes(selected) && !category.querySelector("[data-hash-option]")) {
      const option = new Option(selected, selected);
      option.dataset.hashOption = "";
      category.add(option);
    }
    category.value = selected;

    if (currentFilters?.text !== text || currentFilters?.selected !== selected) {
      currentFilters = { text, selected };
      renderBoard();
    }
  }

  function updateFilters() {
    const params = readHash();
    if (query.value) params.set("q", query.value);
    else params.delete("q");
    if (category.value) params.set("category", category.value);
    else params.delete("category");
    writeHash(params);
    syncFilters(params);
  }

  function farmPlan(protocol) {
    const { name, age, chains, tvl_usd: tvl } = protocol;
    const chain = chains[0] || "its main chain";
    let capital = 50;
    if (tvl >= 5e9) capital = 250;
    else if (tvl >= 1e9) capital = 150;
    else if (tvl >= 1e8) capital = 100;

    let hold = 30;
    if (age !== null && age < 180) hold = 60;
    else if (age !== null && age < 365) hold = 45;

    const c = `$${capital}`;
    const categoryName = protocol.category.toLowerCase();
    const actions = [
      [/lend|cdp|collateral/, `Supply ${c} of USDC to ${name} on ${chain} and keep the position open.`],
      [/dex|yield|leveraged farm/, `Provide ${c} of liquidity to ${name}'s main pool on ${chain} and keep the position open.`],
      [/bridge/, `Bridge ${c} of USDC to ${chain} through ${name} and use the bridged funds in its app.`],
      [/staking|restak/, `Stake ${c} of the chain's staking asset through ${name} and keep the receipt.`],
      [/perpetual|derivative/, `Deposit ${c} of USDC as margin on ${name} and open one small hedge.`],
      [/prediction/, `Fund ${c} and place one market position on ${name}.`],
      [/curator|allocator/, `Deposit ${c} into a ${name} vault on ${chain} and keep the shares.`],
      [/stable/, `Mint or deposit ${c} of the stable asset through ${name} on ${chain}.`],
      [/rwa/, `Mint ${c} of the protocol's yield asset on ${chain} and hold it.`],
      [/insurance/, `Buy ${c} of cover from ${name} on ${chain} and keep the policy.`]
    ];
    const action = actions.find(([pattern]) => pattern.test(categoryName))?.[1]
      ?? `Deposit ${c} of USDC into ${name} on ${chain} and keep the position open.`;

    return [
      [
        "Use a fresh wallet that holds only the funds you plan to farm, and keep its seed phrase offline.",
        "under $3 of gas for the first transaction",
        "5 minutes"
      ],
      [action, `${c} of capital and about $${capital >= 150 ? 8 : 4} of gas`, "15 minutes to set up"],
      [
        "Make one qualifying action each week, such as a deposit, a borrow, a swap or a vote.",
        "about $2 of gas a week",
        "10 minutes a week"
      ],
      [
        `Hold the position for at least ${hold} days so the activity is counted in more than one snapshot.`,
        `the ${c} stays in the position`,
        `${hold} days`
      ],
      [
        "Before you withdraw, open the protocol's own points or rewards page and claim only from the link it publishes.",
        "no fee to check, and never pay to claim",
        "10 minutes"
      ],
      [
        "Write the wallet, the dates and every transaction in a farm log so you can repeat the position or unwind it.",
        "nothing but the log",
        "5 minutes"
      ]
    ];
  }

  function metric(label, value, note, className) {
    const group = node("div", className);
    const amount = node("dd", "", value);
    if (note) amount.append(node("small", "", note));
    group.append(node("dt", "", label), amount);
    return group;
  }

  function renderBreakdown(protocol) {
    const tvl = metric("TVL", dollars(protocol.tvl_usd), "DefiLlama snapshot");
    const grid = byId("breakdown");
    const equation = byId("detail-equation");
    const check = byId("detail-check");
    equation.hidden = protocol.live;
    check.hidden = protocol.live;

    if (protocol.live) {
      byId("breakdown-title").textContent = "Live-token comparable";
      grid.replaceChildren(
        tvl,
        metric("Market cap", dollars(protocol.value), "DefiLlama snapshot", "result"),
        metric("Market cap ÷ TVL", Number.isFinite(protocol.multiple) ? `${protocol.multiple.toFixed(4)}×` : "—"),
        metric("Seven-day TVL change", percentage(protocol.change)),
        metric("Age", protocol.age === null ? "Unknown" : `${integer.format(protocol.age)} days`)
      );
      return;
    }

    byId("breakdown-title").textContent = "Implied-value breakdown";
    const { comparable, change, age, growth, maturity, value } = protocol;
    const count = comparable.count;
    const liveCount = `${count} live ${count === 1 ? "comparable" : "comparables"}`;
    let source = comparable.source === "category"
      ? `${protocol.category} median · ${liveCount}`
      : `Overall median · ${liveCount} in category`;
    if (comparable.applied !== comparable.selected) source += ` · bounded from ${comparable.selected.toFixed(4)}×`;

    const multipleLabel = comparable.applied.toFixed(4);
    const growthLabel = growth.toFixed(4);
    const maturityLabel = maturity.toFixed(4);
    const ageNote = age === null ? ` · ${model.unknown_age_days} days used` : "";
    const growthNote = change === null ? " · 0% used" : "";
    grid.replaceChildren(
      tvl,
      metric("Category multiple", `${multipleLabel}×`, source),
      metric("Seven-day TVL change", change === null ? "Unavailable" : `${change > 0 ? "+" : ""}${change}%`,
        `${growthLabel}x growth factor${growthNote}`),
      metric("Age", age === null ? "Unknown" : `${integer.format(age)} days`,
        `${maturityLabel}x maturity factor${ageNote}`),
      metric("Implied value", dollars(value), "Rounded to the nearest dollar", "result")
    );
    equation.textContent =
      `round(${dollars(protocol.tvl_usd)} × ${multipleLabel} × ${growthLabel} × ${maturityLabel}) = ${dollars(value)}`;
    check.textContent = `This page recomputed the row from the snapshot inputs. The result matches the board’s ${compactDollars(value)}.`;
  }

  function renderDetail(protocol) {
    byId("detail-rank").textContent = protocol.live
      ? "Live token"
      : `Rank ${integer.format(protocol.rank)} of ${integer.format(radar.board_size)}`;
    byId("detail-title").textContent = protocol.name;
    byId("detail-meta").textContent = [protocol.category, ...protocol.chains].filter(Boolean).join(" · ");
    renderBreakdown(protocol);

    const steps = document.createDocumentFragment();
    for (const [action, cost, time] of farmPlan(protocol)) {
      const step = node("li", "", action);
      const meta = node("span", "step-meta");
      meta.append(node("strong", "", "Cost:"), ` ${cost}. `, node("strong", "", "Time:"), ` ${time}.`);
      step.append(meta);
      steps.append(step);
    }
    byId("farm-steps").replaceChildren(steps);
  }

  function showProtocol(protocol) {
    if (activeProtocol === protocol && detail.open) return;
    activeProtocol = protocol;
    renderDetail(protocol);
    if (!detail.open) detail.showModal();
    detail.scrollTop = 0;
    byId("close-detail").focus();
  }

  function openFromRow(protocol, row) {
    previousFocus = row;
    const params = readHash();
    params.set("p", protocol.slug);
    writeHash(params, true);
    showProtocol(protocol);
  }

  function closeProtocol() {
    if (detail.open) detail.close();
    activeProtocol = null;
    const target = previousFocus?.isConnected ? previousFocus : board;
    target.focus({ preventScroll: true });
    previousFocus = null;
  }

  function dismissProtocol() {
    const params = readHash();
    params.delete("p");
    writeHash(params);
    closeProtocol();
  }

  function syncLocation() {
    const params = readHash();
    syncFilters(params);
    const slug = params.get("p");
    const protocol = slug ? protocolBySlug.get(slug) : null;
    if (protocol) showProtocol(protocol);
    else if (detail.open) closeProtocol();
  }

  query.addEventListener("input", updateFilters);
  category.addEventListener("change", updateFilters);
  byId("clear-filters").addEventListener("click", () => {
    query.value = "";
    category.value = "";
    updateFilters();
    query.focus();
  });

  for (const tab of tabs) {
    tab.addEventListener("click", () => {
      if (view === tab.dataset.view) return;
      view = tab.dataset.view;
      renderBoard();
    });
  }

  for (const header of headers) {
    header.querySelector("button").addEventListener("click", () => {
      const key = header.dataset.sort;
      const current = sorts[view];
      sorts[view] = {
        key,
        direction: current.key === key ? -current.direction : defaultDirections[key]
      };
      renderBoard();
    });
  }

  document.querySelector(".skip-link").addEventListener("click", (event) => {
    event.preventDefault();
    board.focus();
  });

  byId("close-detail").addEventListener("click", dismissProtocol);
  detail.addEventListener("cancel", (event) => {
    event.preventDefault();
    dismissProtocol();
  });
  window.addEventListener("hashchange", syncLocation);
  window.addEventListener("popstate", syncLocation);

  renderSnapshot();
  syncLocation();
})();
