/**
 * One search for the whole site - SITE_SEARCH_2026_12_18.
 *
 * Asked on 18 Dec (the research guide, Phase 1): "The header search finds articles, verses, names and terms together,
 * with or without diacritics, in clean snippets." Two database functions answer (the automaton's
 * docs/cloud/C33_site_search_2026-12-18.sql):
 *   - srangam_search_site(q, k): published articles (title, dek, theme, tags and the body) and the cultural terms, for
 *     everyone, signed in or not;
 *   - corpus_reader_search_all(q, k): verses and names of the working corpus, for invited readers only. It is asked
 *     only when useCorpusAccess() says this account may read the corpus: signed out it is never asked, and the
 *     database refuses anyone else anyway (corpus._reader_gate()).
 * Both fold diacritics as fold() below does (NFD, the combining marks U+0300-U+036F out, lower case), so "Satisar"
 * finds "Satīsar" and "HAIHAYA" finds "Haihaya". Snippets arrive as plain text; highlightParts() marks the words here,
 * as text parts: no HTML comes from the server and none is set on the page.
 */
import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { useCorpusAccess } from '@/lib/corpusAccess';
import { stripExportArtifacts } from '@/lib/textSanitizer';

export const SITE_SEARCH_MARK = 'SITE_SEARCH_2026_12_18';
export const MIN_QUERY = 2;
export const MAX_QUERY = 200;
/** The database counts at most this many rows of a kind: a total of TOTAL_CAP means "this many or more". */
export const TOTAL_CAP = 1000;
const TIMEOUT_MS = 15000;

/** The fold, the same as public.srangam_fold() in the database. */
export function fold(s: string | null | undefined): string {
  return (s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
}

export function cleanQuery(q: string | null | undefined): string {
  return (q ?? '').replace(/\s+/g, ' ').trim().slice(0, MAX_QUERY);
}

/** Worth asking the database: at least two characters once folded (it answers 22023 below that), counted as the
 *  database counts them (code points, not UTF-16 units). */
export function searchable(q: string | null | undefined): boolean {
  return Array.from(fold(cleanQuery(q)).trim()).length >= MIN_QUERY;
}

/** Devanagari in the query: the search reads Roman letters (IAST or plain) only, so the pages say so instead of
 *  showing nothing. */
export function hasDevanagari(q: string | null | undefined): boolean {
  return /[\u0900-\u097f]/.test(q ?? '');
}
export const DEVANAGARI_NOTE = 'The search reads Roman letters (IAST or plain), not Devanagari yet: try "Rgveda" or "Ṛgveda".';
/** A total at the cap: the verses shown are the best of many. */
export const MANY_NOTE = 'Many verses match: add a word to narrow them.';

/** The folded words of a query, as public.srangam_search_words() makes them: letters and digits, two or more, at most 8. */
export function searchWords(q: string | null | undefined): string[] {
  const out: string[] = [];
  for (const w of fold(q).split(/[^\p{L}\p{N}]+/u)) {
    if (w.length >= 2 && !out.includes(w)) out.push(w);
    if (out.length === 8) break;
  }
  return out;
}

export interface Part { text: string; mark: boolean }

/** A plain text in parts, a word marked when its fold starts with one of the (folded) query words. No HTML. */
export function highlightParts(text: string | null | undefined, words: readonly string[]): Part[] {
  const src = text ?? '';
  if (!src) return [];
  if (!words.length) return [{ text: src, mark: false }];
  const out: Part[] = [];
  const push = (t: string, mark: boolean) => {
    if (!t) return;
    const prev = out[out.length - 1];
    if (prev && prev.mark === mark) prev.text += t;
    else out.push({ text: t, mark });
  };
  const re = /[\p{L}\p{M}\p{N}]+/gu;
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(src)) !== null) {
    const f = fold(m[0]);
    if (words.some((w) => f.startsWith(w))) {
      push(src.slice(last, m.index), false);
      push(m[0], true);
      last = m.index + m[0].length;
    }
  }
  push(src.slice(last), false);
  return out;
}

export interface SiteRow {
  kind: 'article' | 'term';
  /** An article's slug; a term's term (what /sources/sanskrit-terminology filters on). */
  key: string;
  title: string;
  /** An article's theme; a term's module. */
  subtitle: string | null;
  snippet: string | null;
  score: number;
  /** How many of this kind match (at most TOTAL_CAP). */
  total: number;
}

export interface CorpusRow {
  kind: 'verse' | 'name';
  key: string;
  /** A verse's text title; a name's canonical form. */
  title: string;
  /** A verse's reference (verse_ref, else page.idx); a name's kind. */
  subtitle: string | null;
  snippet: string | null;
  score: number;
  total: number;
  doc_code: string | null;
  page_no: number | null;
  idx: number | null;
  verse_ref: string | null;
  /** A verse's IAST, about 100 characters around the match. */
  iast: string | null;
  mentions: number | null;
  texts: number | null;
}

export interface SearchAnswer<T> {
  ok: boolean;
  rows: T[];
  /** Non-null exactly when ok === false. */
  error: string | null;
  /** The database refused this account the working corpus. */
  refused: boolean;
  /** The database has no such function yet (C33 not pasted): the pages then leave that part out quietly. */
  missing: boolean;
}

const answered = <T,>(rows: T[]): SearchAnswer<T> => ({ ok: true, rows, error: null, refused: false, missing: false });
const failed = <T,>(error: string, more: Partial<SearchAnswer<T>> = {}): SearchAnswer<T> =>
  ({ ok: false, rows: [], error, refused: false, missing: false, ...more });
const MISSING_RE = /PGRST202|could not find the function|does not exist|schema cache/i;
// as src/lib/corpusMirror.ts (not imported from there: this file is in every page's first load, the reader is not)
const REFUSED_RE = /signed-in readers only|permission denied|not allowed|42501/i;
const REFUSED_TEXT = 'The working corpus is open to signed-in readers only.';

function withTimeout<T>(p: PromiseLike<T>): Promise<T | { __timeout: true }> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const t = new Promise<{ __timeout: true }>((resolve) => { timer = setTimeout(() => resolve({ __timeout: true }), TIMEOUT_MS); });
  return Promise.race([Promise.resolve(p), t]).finally(() => clearTimeout(timer));
}

const tidy = (s: string | null | undefined): string | null => (s == null ? null : stripExportArtifacts(s));

type RpcAnswer = { data?: unknown; error?: { code?: string; message?: string } | null };

/** One call, with the reader pages' contract (src/lib/corpusMirror.ts): refused is not a failure, missing is quiet. */
async function rpcRows<T>(fn: string, args: Record<string, unknown>): Promise<SearchAnswer<T>> {
  let res: RpcAnswer | { __timeout: true } | null;
  try {
    const db = supabase as unknown as { rpc: (f: string, a: Record<string, unknown>) => PromiseLike<RpcAnswer> };
    res = await withTimeout(db.rpc(fn, args));
  } catch (e: unknown) {
    return failed<T>(e instanceof Error && e.message ? e.message : 'The search could not be reached.');
  }
  if (!res) return failed<T>('The search answered in an unexpected form.');
  if ('__timeout' in res) return failed<T>('The search took too long. Please try again.');
  if (res.error) {
    const msg = String(res.error.message ?? res.error);
    const refused = res.error.code === '42501' || REFUSED_RE.test(msg);
    const missing = !refused && (res.error.code === 'PGRST202' || (msg.includes(fn) && MISSING_RE.test(msg)));
    return failed<T>(refused ? REFUSED_TEXT : msg, { refused, missing });
  }
  if (!Array.isArray(res.data)) return failed<T>('The search answered in an unexpected form.');
  return answered(res.data as T[]);
}

/** Published articles and cultural terms (srangam_search_site), for everyone. */
export async function searchSite(q: string, k = 8): Promise<SearchAnswer<SiteRow>> {
  const query = cleanQuery(q);
  if (!searchable(query)) return answered<SiteRow>([]);
  const r = await rpcRows<SiteRow>('srangam_search_site', { q: query, k });
  return r.ok ? answered(r.rows.map((x) => ({ ...x, title: tidy(x.title) ?? x.key, snippet: tidy(x.snippet) }))) : r;
}

/** Verses and names of the working corpus (corpus_reader_search_all), for invited readers only. */
export async function searchCorpusAll(q: string, k = 8): Promise<SearchAnswer<CorpusRow>> {
  const query = cleanQuery(q);
  if (!searchable(query)) return answered<CorpusRow>([]);
  return rpcRows<CorpusRow>('corpus_reader_search_all', { q: query, k });
}

// ---- links ----------------------------------------------------------------------------------------------------

export function articleHref(slug: string): string {
  return `/articles/${slug}`;
}

/** The reader's link to a verse: /corpus/<doc>?at=<page_no>.<idx>, the form of atHref() in src/lib/corpusLibrary.ts. */
export function verseHref(r: Pick<CorpusRow, 'doc_code' | 'page_no' | 'idx'>): string {
  return `/corpus/${encodeURIComponent(r.doc_code ?? '')}?at=${encodeURIComponent(`${r.page_no}.${r.idx}`)}`;
}

export function nameHref(canonical: string): string {
  return `/corpus/names/${encodeURIComponent(canonical)}`;
}

/** The terminology page opens filtered to the term (it reads ?q=). */
export function termHref(term: string): string {
  return `/sources/sanskrit-terminology?q=${encodeURIComponent(term)}`;
}

export const SEARCH_TABS = ['all', 'articles', 'verses', 'names', 'terms'] as const;
export type SearchTab = (typeof SEARCH_TABS)[number];

export function searchHref(q: string, tab?: SearchTab): string {
  return `/search?query=${encodeURIComponent(q.trim())}${tab && tab !== 'all' ? `&tab=${tab}` : ''}`;
}

/** Sign in, then come back to these results (the sign-in page takes a return path of at most 300 characters). */
export function signInHref(q: string): string {
  const back = searchHref(q);
  return `/auth?next=${encodeURIComponent(back.length <= 300 ? back : '/search')}`;
}

/** "12", or "1,000+" at the database's cap. */
export function countLabel(total: number | null | undefined): string {
  const n = Math.max(0, Math.trunc(Number(total) || 0));
  return n >= TOTAL_CAP ? `${TOTAL_CAP.toLocaleString('en-GB')}+` : n.toLocaleString('en-GB');
}

// ---- articles: the article search as before, then what only the folded search found --------------------------

/** The shape of useSearchArticles()'s results (src/hooks/useSearchArticles.ts). */
export interface ArticleItem {
  id: string;
  title: string;
  excerpt: string;
  slug: string;
  theme: string;
  tags: string[];
  readTime?: number;
  author?: string;
  date?: string;
  score: number;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- the hook's own type, kept as it is
  matchedContent?: any[];
  matchType: string;
  source: 'json' | 'database';
}

const lastSegment = (slug: string) => (slug.replace(/\/+$/, '').split('/').pop() ?? '').toLowerCase();
const titleKey = (t: string) => fold(t).replace(/[^\p{L}\p{N}]+/gu, '');

/** The article hook's results as they are, then the folded site search's articles the hook did not find. The same
 *  article is never listed twice: the same id, the same slug or the same title is the same article. */
export function mergeArticles(hook: ArticleItem[], site: SiteRow[]): ArticleItem[] {
  const seen = new Set<string>();
  for (const a of hook) {
    seen.add(`id:${a.id}`);
    seen.add(`slug:${lastSegment(a.slug)}`);
    if (a.title) seen.add(`title:${titleKey(a.title)}`);
  }
  const extras: ArticleItem[] = [];
  for (const r of site) {
    if (r.kind !== 'article') continue;
    const keys = [`id:${r.key}`, `slug:${r.key.toLowerCase()}`, `title:${titleKey(r.title)}`];
    if (keys.some((x) => seen.has(x))) continue;
    keys.forEach((x) => seen.add(x));
    extras.push({
      id: `site:${r.key}`, title: r.title, excerpt: r.snippet ?? '', slug: articleHref(r.key), theme: r.subtitle ?? '',
      tags: [], score: Math.round((r.score || 0) * 100), matchedContent: [], matchType: 'content', source: 'database',
    });
  }
  return [...hook, ...extras];
}

// ---- the hook -------------------------------------------------------------------------------------------------

export function useDebounced<T>(value: T, ms = 250): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

export interface SiteSearch {
  /** The (cleaned, settled) query these answers are for, and its folded words for highlighting. */
  query: string;
  words: string[];
  articles: SiteRow[];
  terms: SiteRow[];
  verses: CorpusRow[];
  names: CorpusRow[];
  totals: { articles: number; terms: number; verses: number; names: number };
  /** May this account search the working corpus (as the menus know it)? While unknown, false and not asked. */
  canRead: boolean;
  checked: boolean;
  siteLoading: boolean;
  corpusLoading: boolean;
  siteError: string | null;
  corpusError: string | null;
  corpusRefused: boolean;
}

export function useSiteSearch(query: string, opts: { k?: number; enabled?: boolean } = {}): SiteSearch {
  const k = opts.k ?? 8;
  const q = useDebounced(cleanQuery(query), 250);
  const access = useCorpusAccess();
  const on = (opts.enabled ?? true) && searchable(q);
  const site = useQuery({
    queryKey: ['site-search', q, k],
    queryFn: () => searchSite(q, k),
    enabled: on,
    staleTime: 60_000,
    retry: false,
    placeholderData: (prev) => prev,
  });
  const corpus = useQuery({
    queryKey: ['site-search-corpus', q, k],
    queryFn: () => searchCorpusAll(q, k),
    enabled: on && access.canRead,
    staleTime: 60_000,
    retry: false,
    placeholderData: (prev) => prev,
  });
  const s = on && site.data ? site.data : null;
  const c = on && access.canRead && corpus.data ? corpus.data : null;
  const srows = s?.ok ? s.rows : [];
  const crows = c?.ok ? c.rows : [];
  const of = <T extends { kind: string; total: number }>(rows: T[], kind: string) => rows.filter((r) => r.kind === kind);
  const total = (rows: { kind: string; total: number }[], kind: string) => rows.find((r) => r.kind === kind)?.total ?? 0;
  return {
    query: q,
    words: searchWords(q),
    articles: of(srows, 'article'),
    terms: of(srows, 'term'),
    verses: of(crows, 'verse'),
    names: of(crows, 'name'),
    totals: { articles: total(srows, 'article'), terms: total(srows, 'term'), verses: total(crows, 'verse'), names: total(crows, 'name') },
    canRead: access.canRead,
    checked: access.checked,
    siteLoading: on && site.isFetching,
    corpusLoading: on && access.canRead && corpus.isFetching,
    siteError: s && !s.ok && !s.missing ? s.error : null,
    corpusError: c && !c.ok && !c.missing && !c.refused ? c.error : null,
    corpusRefused: !!c && c.refused,
  };
}
