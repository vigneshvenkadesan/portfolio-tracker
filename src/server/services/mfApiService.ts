/**
 * Isolated MFAPI (https://api.mfapi.in) server-side client.
 * Provides caching, timeout protection, and strict exact-match lookup.
 * Does NOT touch MongoDB holdings, transactions, goals, or SIP schedules.
 */

import {
  buildMfSearchQuery,
  isExactSchemeNameMatch,
  type MfApiSchemeResponse,
  type MfApiSearchResult,
  type MfSchemeMatchResult,
} from '../../shared/mfAnalytics.ts';

const MFAPI_BASE_URL = 'https://api.mfapi.in';
const DEFAULT_TIMEOUT_MS = 10_000;

interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

const searchCache = new Map<string, CacheEntry<MfApiSearchResult[]>>();
const historyCache = new Map<number, CacheEntry<MfApiSchemeResponse>>();
const latestCache = new Map<number, CacheEntry<MfApiSchemeResponse>>();

const SEARCH_TTL_MS = 6 * 60 * 60 * 1000; // 6 hours
const HISTORY_TTL_MS = 60 * 60 * 1000; // 1 hour
const LATEST_TTL_MS = 15 * 60 * 1000; // 15 minutes

async function fetchJsonWithTimeout<T>(url: string, timeoutMs = DEFAULT_TIMEOUT_MS): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: { Accept: 'application/json' },
      cache: 'no-store',
    });
    if (!res.ok) {
      throw new Error(`MFAPI responded with HTTP ${res.status}`);
    }
    return (await res.json()) as T;
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      throw new Error('MFAPI request timed out. Please retry.');
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

export async function searchMfSchemes(query: string): Promise<MfApiSearchResult[]> {
  const trimmed = String(query ?? '').trim();
  if (trimmed.length < 2) return [];

  const cacheKey = trimmed.toLowerCase();
  const cached = searchCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.value;
  }

  const url = `${MFAPI_BASE_URL}/mf/search?q=${encodeURIComponent(trimmed)}`;
  const raw = await fetchJsonWithTimeout<MfApiSearchResult[]>(url);
  const results = Array.isArray(raw)
    ? raw
        .filter((item) => Number.isFinite(Number(item?.schemeCode)) && Boolean(item?.schemeName))
        .map((item) => ({
          schemeCode: Number(item.schemeCode),
          schemeName: String(item.schemeName),
        }))
    : [];

  searchCache.set(cacheKey, { value: results, expiresAt: Date.now() + SEARCH_TTL_MS });
  return results;
}

export async function fetchMfSchemeHistory(schemeCode: number): Promise<MfApiSchemeResponse> {
  const code = Number(schemeCode);
  if (!Number.isInteger(code) || code <= 0) {
    throw new Error('Invalid MFAPI scheme code.');
  }

  const cached = historyCache.get(code);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.value;
  }

  const url = `${MFAPI_BASE_URL}/mf/${code}`;
  const json = await fetchJsonWithTimeout<MfApiSchemeResponse>(url, 15_000);
  if (!json || !json.meta || !Array.isArray(json.data) || json.data.length === 0) {
    throw new Error(`MFAPI returned no historical NAV data for scheme ${code}.`);
  }

  historyCache.set(code, { value: json, expiresAt: Date.now() + HISTORY_TTL_MS });
  return json;
}

export async function fetchMfSchemeLatest(schemeCode: number): Promise<MfApiSchemeResponse> {
  const code = Number(schemeCode);
  if (!Number.isInteger(code) || code <= 0) {
    throw new Error('Invalid MFAPI scheme code.');
  }

  const cached = latestCache.get(code);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.value;
  }

  const url = `${MFAPI_BASE_URL}/mf/${code}/latest`;
  const json = await fetchJsonWithTimeout<MfApiSchemeResponse>(url);
  if (!json || !json.meta || !Array.isArray(json.data) || json.data.length === 0) {
    throw new Error(`MFAPI returned no latest NAV for scheme ${code}.`);
  }

  latestCache.set(code, { value: json, expiresAt: Date.now() + LATEST_TTL_MS });
  return json;
}

/**
 * Strictly match an invested portfolio scheme against MFAPI.
 * Priority:
 *   1. Exact ISIN match (`isin_growth` or `isin_div_reinvestment`)
 *   2. Exact normalized scheme name match
 *   3. Otherwise flag as `UNMATCHED_MANUAL_REQUIRED` with candidate list — never auto-pick a similar fund.
 */
export async function strictMatchPortfolioScheme(input: {
  schemeName: string;
  isin?: string;
}): Promise<MfSchemeMatchResult> {
  const query = buildMfSearchQuery(input.schemeName);
  if (query.length < 2) {
    return {
      status: 'UNMATCHED_MANUAL_REQUIRED',
      matchedScheme: null,
      matchedMeta: null,
      candidates: [],
      reason: 'Scheme name is too short to search MFAPI safely.',
    };
  }

  const candidates = await searchMfSchemes(query);
  if (candidates.length === 0) {
    return {
      status: 'UNMATCHED_MANUAL_REQUIRED',
      matchedScheme: null,
      matchedMeta: null,
      candidates: [],
      reason: `No MFAPI schemes found for "${query}". Please map manually.`,
    };
  }

  const targetIsin = String(input.isin ?? '').trim().toUpperCase();

  // 1) If we have an ISIN, inspect top exact/likely candidates using /latest (fast & small payload)
  if (targetIsin) {
    const exactNameCandidates = candidates.filter((c) =>
      isExactSchemeNameMatch(c.schemeName, input.schemeName)
    );
    const ordered = [
      ...exactNameCandidates,
      ...candidates.filter((c) => !exactNameCandidates.some((e) => e.schemeCode === c.schemeCode)),
    ].slice(0, 8);

    const checks = await Promise.allSettled(
      ordered.map(async (c) => ({
        candidate: c,
        latest: await fetchMfSchemeLatest(c.schemeCode),
      }))
    );

    for (const res of checks) {
      if (res.status !== 'fulfilled') continue;
      const meta = res.value.latest.meta;
      const gIsin = String(meta?.isin_growth ?? '').trim().toUpperCase();
      const dIsin = String(meta?.isin_div_reinvestment ?? '').trim().toUpperCase();
      if (targetIsin === gIsin || targetIsin === dIsin) {
        return {
          status: 'MATCHED_EXACT_ISIN',
          matchedScheme: res.value.candidate,
          matchedMeta: meta,
          candidates: candidates.slice(0, 12),
          reason: `Matched exact ISIN ${targetIsin}.`,
        };
      }
    }
  }

  // 2) Exact normalized scheme name match
  const exactName = candidates.find((c) => isExactSchemeNameMatch(c.schemeName, input.schemeName));
  if (exactName) {
    let matchedMeta = null;
    try {
      const latest = await fetchMfSchemeLatest(exactName.schemeCode);
      matchedMeta = latest.meta;
    } catch {
      matchedMeta = null;
    }
    return {
      status: 'MATCHED_EXACT_NAME',
      matchedScheme: exactName,
      matchedMeta,
      candidates: candidates.slice(0, 12),
      reason: 'Matched exact normalized scheme name (verify ISIN if multiple plans exist).',
    };
  }

  // 3) No exact match -> flag for manual mapping (do NOT auto-select a similar fund)
  return {
    status: 'UNMATCHED_MANUAL_REQUIRED',
    matchedScheme: null,
    matchedMeta: null,
    candidates: candidates.slice(0, 12),
    reason: 'No exact ISIN or exact scheme name match found. Please confirm mapping manually.',
  };
}
