// Token Radar — the radar-2 implied-value model (fresh implementation).
//
// What this file does, in one paragraph: it reads the sealed DefiLlama snapshot
// (758 protocols, one watchlist of 40), works out what a token would be worth for
// every protocol that records none, ranks the 178 worth ranking, and writes the
// farm plan each row carries. The ranking is the entry's own claim: a protocol's
// implied value follows from its own TVL, its seven-day growth and how long it
// has run with no token — never from a hardcoded list of names.
//
// The model, exactly:
//   multiple  = the upper median of market-cap / TVL over the live-token protocols
//               in the same category (only when at least 3 are counted), otherwise
//               the overall upper median 0.1691; the multiple actually used is kept
//               inside [0.02, 2.5]. Medians are rounded to four decimals first.
//   growth    = 1 + clamp(change_7d, -50, 100) / 100 * 0.5 (a missing change is 0).
//   maturity  = 0.6 + min(age_days, 1095) / 1095 * 0.4 (an unknown age is 365 days).
//   implied   = round(TVL * multiple * growth * maturity), in whole dollars.
// The board is the watchlist (40, at or above the $50M floor) plus the early
// protocols below the floor that pass the same cleanliness rule the house used
// for the watchlist: no token recorded, no wrapped / staked / bridged product,
// no version-suffixed name, no exchange-prefixed name, and none of the excluded
// categories. Live-token protocols are set aside: the 24 largest by market cap
// outside centralized exchanges, shown on the dashboard's Live tab.

export interface SnapshotProtocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

/** One ranked row of the board, as written to board.json. */
export interface BoardRow {
  rank: number;
  slug: string;
  name: string;
  category: string;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  age_days: number | null;
  implied_value_usd: number;
  multiple: number;
  multiple_source: 'category' | 'overall';
  growth_multiplier: number;
  maturity_multiplier: number;
  farm_steps: string[];
}

/** One live-token comparable, as shown on the dashboard's Live tab. */
export interface LiveRow {
  slug: string;
  name: string;
  category: string;
  chains: string[];
  tvl_usd: number;
  mcap_usd: number;
  change_7d: number | null;
  multiple: number;
}

/** One line of the category-comparables table. */
export interface Comparable {
  category: string;
  live_n: number;
  median: number | null;
  applied: number;
  source: 'category' | 'overall';
}

/** The dashboard's data object, written out as data.js. */
export interface Radar {
  as_of: string;
  source: string;
  floor_usd: number;
  model: RadarModel;
  model_version: string;
  watchlist_size: number;
  board_size: number;
  early_size: number;
  live_size: number;
  multiples: Comparable[];
  rows: BoardRow[];
  live: LiveRow[];
}

export interface RadarModel {
  multiple_mode: string;
  overall_multiple: number;
  multiple_floor: number;
  multiple_cap: number;
  min_live_n: number;
  growth_weight: number;
  growth_floor: number;
  growth_cap: number;
  maturity_floor: number;
  maturity_range: number;
  maturity_days: number;
  unknown_age_days: number;
}

/** The radar-2 constants. The overall median below is filled in at build time. */
const MODEL: RadarModel = {
  multiple_mode: 'category-comparable',
  overall_multiple: 0.1691,
  multiple_floor: 0.02,
  multiple_cap: 2.5,
  min_live_n: 3,
  growth_weight: 0.5,
  growth_floor: -50,
  growth_cap: 100,
  maturity_floor: 0.6,
  maturity_range: 0.4,
  maturity_days: 1095,
  unknown_age_days: 365,
};

const MODEL_VERSION = 'radar-2';
const LIVE_SHOWCASE_SIZE = 24;
const LIVE_SHOWCASE_EXCLUDED_CATEGORY = 'CEX';

/** Categories the house's cleanliness rule keeps off the board entirely. */
const BOARD_EXCLUDED_CATEGORIES = new Set([
  'Bridge',
  'Canonical Bridge',
  'Liquid Staking',
  'Liquid Restaking',
  'Restaked BTC',
  'CEX',
]);

/** Exchange names a board protocol's name must not start with. */
const EXCHANGE_PREFIXES = [
  'Binance',
  'Coinbase',
  'Bybit',
  'Kraken',
  'Bitget',
  'OKX',
  'Bitfinex',
  'Gemini',
];

/** A trailing version marker: a space, then V2 / v2 / 2.0 or the like. */
const VERSION_SUFFIX = /\s+(V\d+|v\d+|\d+\.\d+)\s*$/;
/** A whole word wrapped, staked or staking, in any case. */
const WRAPPED_WORD = /\b(wrapped|staked|staking)\b/i;

/** Keep a number inside [low, high]. */
function clampNumber(value: number, low: number, high: number): number {
  return Math.min(high, Math.max(low, value));
}

/** Round to four decimals, the precision the board prints multiples at. */
function toFourDecimals(value: number): number {
  return Math.round(value * 10000) / 10000;
}

/**
 * The upper median: the sorted list's middle element, taking the upper of the
 * two middles when the count is even. (A plain average-of-middles would put
 * Basis Trading at 0.4822; the board's comparables use 0.6544.)
 */
function upperMedian(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)]!;
}

/** Whole days from a YYYY-MM-DD date to the snapshot date, or null. */
function daysBetween(fromDay: string | null, toDay: string): number | null {
  if (fromDay === null) return null;
  const from = Date.parse(`${fromDay}T00:00:00Z`);
  const to = Date.parse(`${toDay}T00:00:00Z`);
  if (!Number.isFinite(from) || !Number.isFinite(to)) return null;
  return Math.floor((to - from) / 86400000);
}

/**
 * Parse the sealed snapshot. The shape is checked just enough to fail loudly
 * on a wrong file instead of scoring garbage: an object with a protocols array
 * and a watchlist array.
 */
export function parseSnapshot(text: string): Snapshot {
  const parsed: unknown = JSON.parse(text);
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new Error('snapshot: the top level is not an object');
  }
  const record = parsed as Record<string, unknown>;
  if (!Array.isArray(record.protocols) || !Array.isArray(record.watchlist)) {
    throw new Error('snapshot: protocols and watchlist must both be arrays');
  }
  if (typeof record.as_of !== 'string' || typeof record.source !== 'string' || typeof record.floor_usd !== 'number') {
    throw new Error('snapshot: as_of, source and floor_usd are required');
  }
  return parsed as Snapshot;
}

/**
 * A protocol's market-cap / TVL ratio, or null when it records no token or no
 * TVL to divide by. A zero market cap still counts: it is a live protocol whose
 * token trades at nothing, and it belongs in the median's count.
 */
function liveRatio(protocol: SnapshotProtocol): number | null {
  if (protocol.mcap_usd === null || protocol.tvl_usd <= 0) return null;
  return protocol.mcap_usd / protocol.tvl_usd;
}

/**
 * The comparables table for the board's categories, plus the overall median.
 * live_n counts every live-token protocol in the category (a zero market cap
 * included); the median is the upper median of their ratios, rounded to four
 * decimals, and is null when fewer than three are counted. The multiple a row
 * actually uses is the category median when one exists, else the overall
 * median, kept inside [floor, cap].
 */
function buildComparables(
  live: SnapshotProtocol[],
  boardCategories: string[],
): { table: Comparable[]; overall: number; byCategory: Map<string, Comparable> } {
  const ratiosByCategory = new Map<string, number[]>();
  const allRatios: number[] = [];
  for (const protocol of live) {
    const ratio = liveRatio(protocol);
    if (ratio === null) continue;
    allRatios.push(ratio);
    const bucket = ratiosByCategory.get(protocol.category ?? '');
    if (bucket === undefined) ratiosByCategory.set(protocol.category ?? '', [ratio]);
    else bucket.push(ratio);
  }
  const overall = toFourDecimals(upperMedian(allRatios) ?? MODEL.overall_multiple);
  const table: Comparable[] = [];
  const byCategory = new Map<string, Comparable>();
  for (const category of boardCategories) {
    const ratios = ratiosByCategory.get(category) ?? [];
    const count = ratios.length;
    const median = count >= MODEL.min_live_n ? toFourDecimals(upperMedian(ratios)!) : null;
    const chosen = median !== null ? median : overall;
    const entry: Comparable = {
      category,
      live_n: count,
      median,
      applied: clampNumber(chosen, MODEL.multiple_floor, MODEL.multiple_cap),
      source: median !== null ? 'category' : 'overall',
    };
    table.push(entry);
    byCategory.set(category, entry);
  }
  return { table, overall, byCategory };
}

/**
 * Whether a below-floor protocol belongs on the early radar: it records no
 * token, and it passes the same cleanliness rule the house used for the
 * watchlist (no wrapped / staked / bridged product, no version-suffixed or
 * exchange-prefixed name, none of the excluded categories). The watchlist
 * itself is read from the snapshot, never recomputed: twenty protocols pass
 * this rule on paper but are kept off it by a parent protocol the snapshot
 * does not carry.
 */
function passesEarlyRule(protocol: SnapshotProtocol): boolean {
  if (protocol.mcap_usd !== null) return false;
  if (protocol.gecko_id !== null || protocol.symbol !== null) return false;
  if (protocol.category !== null && BOARD_EXCLUDED_CATEGORIES.has(protocol.category)) return false;
  if (VERSION_SUFFIX.test(protocol.name)) return false;
  if (WRAPPED_WORD.test(protocol.name)) return false;
  for (const exchange of EXCHANGE_PREFIXES) {
    if (protocol.name.startsWith(exchange)) return false;
  }
  return true;
}

/** The growth factor from a seven-day TVL change in per cent (null is 0). */
function growthFactor(change7d: number | null): number {
  const change = change7d ?? 0;
  return 1 + (clampNumber(change, MODEL.growth_floor, MODEL.growth_cap) / 100) * MODEL.growth_weight;
}

/** The maturity factor from an age in days (null is the unknown-age stand-in). */
function maturityFactor(ageDays: number | null): number {
  const age = ageDays ?? MODEL.unknown_age_days;
  return MODEL.maturity_floor + (Math.min(age, MODEL.maturity_days) / MODEL.maturity_days) * MODEL.maturity_range;
}

interface Scored {
  protocol: SnapshotProtocol;
  age: number | null;
  implied: number;
  comparable: Comparable;
  growth: number;
  maturity: number;
}

/** Score one protocol: its implied value from its own figures, unrounded. */
function scoreProtocol(
  protocol: SnapshotProtocol,
  snapshotDate: string,
  comparable: Comparable,
): Scored {
  const age = daysBetween(protocol.listed_at, snapshotDate);
  const growth = growthFactor(protocol.change_7d);
  const maturity = maturityFactor(age);
  const implied = Math.round(protocol.tvl_usd * comparable.applied * growth * maturity);
  return { protocol, age, implied, comparable, growth, maturity };
}

/**
 * The live-token showcase: the largest live-token protocols by market cap,
 * outside centralized exchanges. Sorted largest first; that order is the
 * order the dashboard's Live tab shows.
 */
function liveShowcase(live: SnapshotProtocol[]): LiveRow[] {
  return live
    .filter((protocol) => protocol.category !== LIVE_SHOWCASE_EXCLUDED_CATEGORY)
    .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0))
    .slice(0, LIVE_SHOWCASE_SIZE)
    .map((protocol) => ({
      slug: protocol.slug,
      name: protocol.name,
      category: protocol.category ?? '',
      chains: protocol.chains,
      tvl_usd: protocol.tvl_usd,
      mcap_usd: protocol.mcap_usd ?? 0,
      change_7d: protocol.change_7d,
      multiple: toFourDecimals(liveRatio(protocol) ?? 0),
    }));
}

/**
 * Build the board and the dashboard data from the snapshot.
 *
 * The board is the watchlist plus the early radar, scored and ranked by
 * implied value, most valuable first. Rows carry the rounded multiples the
 * page prints; the implied values themselves are computed from the unrounded
 * growth and maturity factors, so a reader recomputing a row from the printed
 * four-decimal factors lands within a dollar or two of the board, never
 * exactly on it — the page recomputes from the snapshot inputs instead.
 */
export function buildRadar(snapshot: Snapshot): { board: BoardRow[]; radar: Radar } {
  const live = snapshot.protocols.filter((protocol) => protocol.mcap_usd !== null);
  const watchlist = new Set(snapshot.watchlist);
  const floor = snapshot.floor_usd;

  const chosen = snapshot.protocols.filter(
    (protocol) => watchlist.has(protocol.slug) || (protocol.tvl_usd < floor && passesEarlyRule(protocol)),
  );
  const boardCategories = [...new Set(chosen.map((protocol) => protocol.category ?? ''))].sort();
  const { table, overall, byCategory } = buildComparables(live, boardCategories);

  const scored = chosen
    .map((protocol) => scoreProtocol(protocol, snapshot.as_of, byCategory.get(protocol.category ?? '')!))
    .sort((a, b) => b.implied - a.implied);

  const rows: BoardRow[] = scored.map((entry, index) => {
    const protocol = entry.protocol;
    return {
      rank: index + 1,
      slug: protocol.slug,
      name: protocol.name,
      category: protocol.category ?? '',
      chains: protocol.chains,
      tvl_usd: protocol.tvl_usd,
      change_7d: protocol.change_7d,
      mcap_usd: protocol.mcap_usd,
      listed_at: protocol.listed_at,
      age_days: entry.age,
      implied_value_usd: entry.implied,
      multiple: entry.comparable.applied,
      multiple_source: entry.comparable.source,
      growth_multiplier: toFourDecimals(entry.growth),
      maturity_multiplier: toFourDecimals(entry.maturity),
      farm_steps: farmStepsFor(protocol, entry.age).map(stepLine),
    };
  });

  const showcase = liveShowcase(live);
  const radar: Radar = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: floor,
    model: { ...MODEL, overall_multiple: overall },
    model_version: MODEL_VERSION,
    watchlist_size: snapshot.watchlist.length,
    board_size: rows.length,
    early_size: rows.length - snapshot.watchlist.length,
    live_size: showcase.length,
    multiples: table,
    rows: rows.map(({ farm_steps: _steps, ...rest }) => rest),
    live: showcase,
  };
  return { board: rows, radar };
}

/** One step of a farm plan: what to do, what it costs, how long it takes. */
export interface FarmStep {
  action: string;
  cost: string;
  time: string;
}

/** The farm's capital from the protocol's TVL: bigger protocols, bigger stakes. */
function farmCapital(tvlUsd: number): number {
  if (tvlUsd >= 5_000_000_000) return 250;
  if (tvlUsd >= 1_000_000_000) return 150;
  if (tvlUsd >= 100_000_000) return 100;
  return 50;
}

/** How long to hold: younger protocols need longer to count in snapshots. */
function farmHoldDays(ageDays: number | null): number {
  if (ageDays === null) return 30;
  if (ageDays < 180) return 60;
  if (ageDays < 365) return 45;
  return 30;
}

/**
 * The plan's core action, picked by the category's keywords — first match
 * wins, matched on the lowercased category. A category no rule names gets the
 * plain deposit.
 */
function farmAction(category: string, name: string, chain: string, capital: number): string {
  const dollars = `$${capital}`;
  const lowered = category.toLowerCase();
  const rules: Array<[RegExp, string]> = [
    [/lend|cdp|collateral/, `Supply ${dollars} of USDC to ${name} on ${chain} and keep the position open.`],
    [/dex|yield|leveraged farm/, `Provide ${dollars} of liquidity to ${name}'s main pool on ${chain} and keep the position open.`],
    [/bridge/, `Bridge ${dollars} of USDC to ${chain} through ${name} and use the bridged funds in its app.`],
    [/staking|restak/, `Stake ${dollars} of the chain's staking asset through ${name} and keep the receipt.`],
    [/perpetual|derivative/, `Deposit ${dollars} of USDC as margin on ${name} and open one small hedge.`],
    [/prediction/, `Fund ${dollars} and place one market position on ${name}.`],
    [/curator|allocator/, `Deposit ${dollars} into a ${name} vault on ${chain} and keep the shares.`],
    [/stable/, `Mint or deposit ${dollars} of the stable asset through ${name} on ${chain}.`],
    [/rwa/, `Mint ${dollars} of the protocol's yield asset on ${chain} and hold it.`],
    [/insurance/, `Buy ${dollars} of cover from ${name} on ${chain} and keep the policy.`],
  ];
  for (const [pattern, action] of rules) {
    if (pattern.test(lowered)) return action;
  }
  return `Deposit ${dollars} of USDC into ${name} on ${chain} and keep the position open.`;
}

/**
 * The six farm steps for a protocol. Step one is the same everywhere (a fresh
 * wallet, seed offline); step two is the category action; the rest are the
 * weekly rhythm, the hold, the claim and the log.
 */
export function farmStepsFor(protocol: SnapshotProtocol, ageDays: number | null): FarmStep[] {
  const chain = protocol.chains[0] ?? 'its main chain';
  const capital = farmCapital(protocol.tvl_usd);
  const dollars = `$${capital}`;
  const hold = farmHoldDays(ageDays);
  return [
    {
      action: 'Use a fresh wallet that holds only the funds you plan to farm, and keep its seed phrase offline.',
      cost: 'under $3 of gas for the first transaction',
      time: '5 minutes',
    },
    {
      action: farmAction(protocol.category ?? '', protocol.name, chain, capital),
      cost: `${dollars} of capital and about $${capital >= 150 ? 8 : 4} of gas`,
      time: '15 minutes to set up',
    },
    {
      action: 'Make one qualifying action each week, such as a deposit, a borrow, a swap or a vote.',
      cost: 'about $2 of gas a week',
      time: '10 minutes a week',
    },
    {
      action: `Hold the position for at least ${hold} days so the activity is counted in more than one snapshot.`,
      cost: `the ${dollars} stays in the position`,
      time: `${hold} days`,
    },
    {
      action: "Before you withdraw, open the protocol's own points or rewards page and claim only from the link it publishes.",
      cost: 'no fee to check, and never pay to claim',
      time: '10 minutes',
    },
    {
      action: 'Write the wallet, the dates and every transaction in a farm log so you can repeat the position or unwind it.',
      cost: 'nothing but the log',
      time: '5 minutes',
    },
  ];
}

/** One farm step as a single board.json string: action, cost and time. */
export function stepLine(step: FarmStep): string {
  return `${step.action} Cost: ${step.cost} Time: ${step.time}`;
}

/**
 * The board's own refusals, in the scorer's terms: every watchlist slug must
 * be covered, ranks must run 1 to N with implied value never rising, and every
 * row must carry 3 to 12 farm steps of 20 to 600 characters. Null means the
 * board is one the gate accepts.
 */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  if (board.length < 100 || board.length > 4000) {
    return `the board holds ${board.length} rows: hand in 100 to 4000`;
  }
  const seen = new Set<string>();
  for (const row of board) {
    if (seen.has(row.slug)) return `the board names ${row.slug} twice`;
    seen.add(row.slug);
  }
  for (const slug of snapshot.watchlist) {
    if (!seen.has(slug)) return `the board leaves out watchlist protocol ${slug}`;
  }
  for (let index = 0; index < board.length; index += 1) {
    const row = board[index]!;
    if (row.rank !== index + 1) return `rank ${row.rank} sits at position ${index + 1}: ranks must run 1 to ${board.length}`;
    if (!Number.isSafeInteger(row.implied_value_usd) || row.implied_value_usd <= 0) {
      return `${row.slug} has no positive whole implied value`;
    }
    if (index > 0 && row.implied_value_usd > board[index - 1]!.implied_value_usd) {
      return `${row.slug} is worth more than the row ranked above it`;
    }
    if (row.farm_steps.length < 3 || row.farm_steps.length > 12) {
      return `${row.slug} carries ${row.farm_steps.length} farm steps: hand in 3 to 12`;
    }
    for (const step of row.farm_steps) {
      const trimmed = step.trim();
      if (trimmed.length < 20 || trimmed.length > 600) {
        return `${row.slug} has a farm step of ${trimmed.length} characters: hand in 20 to 600`;
      }
    }
  }
  if (board.length > 1 && board[0]!.implied_value_usd === board[board.length - 1]!.implied_value_usd) {
    return 'every row is worth the same: a board that ranks nothing by value is not a ranking';
  }
  return null;
}

/** The dashboard's data file: the radar object as a window.RADAR assignment. */
export function dataScript(radar: Radar): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}
