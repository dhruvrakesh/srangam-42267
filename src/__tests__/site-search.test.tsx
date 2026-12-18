/**
 * SITE_SEARCH_2026_12_18 - one search for the whole site (asked 18 Dec: "The header search finds articles, verses,
 * names and terms together, with or without diacritics, in clean snippets"). The fold here is the database's
 * (public.srangam_fold, C33): the same words give the same result as tests/test_c33_site_search_pg_2026_12_18.py.
 * Signed out, or signed in without the corpus, no corpus_reader_* function is called; a reader gets the four groups.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { HelmetProvider } from 'react-helmet-async';
import type { ReactElement } from 'react';

type Answer = { data: unknown; error: { code?: string; message: string } | null };
interface Chain { select: () => Chain; order: () => Chain; range: () => Promise<{ data: unknown[]; error: null }> }
const sb = vi.hoisted(() => ({ byFn: {} as Record<string, Answer>, calls: [] as string[], args: {} as Record<string, unknown>,
  terms: [] as unknown[] }));
vi.mock('@/integrations/supabase/client', () => {
  const chain = () => {
    const c: Chain = { select: () => c, order: () => c, range: () => Promise.resolve({ data: sb.terms, error: null }) };
    return c;
  };
  return {
    supabase: {
      rpc: (fn: string, args: unknown) => {
        sb.calls.push(fn); sb.args[fn] = args;
        return Promise.resolve(sb.byFn[fn] ?? { data: null, error: null });
      },
      functions: { invoke: (fn: string) => { sb.calls.push(fn); return Promise.resolve({ data: {}, error: null }); } },
      from: (table: string) => { sb.calls.push(`from:${table}`); return chain(); },
    },
  };
});
const auth = vi.hoisted(() => ({ value: {} as Record<string, unknown> }));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => auth.value }));
const hook = vi.hoisted(() => ({ value: { results: [] as unknown[], isLoading: false, error: null as unknown } }));
vi.mock('@/hooks/useSearchArticles', () => ({ useSearchArticles: () => hook.value }));
vi.mock('@/components/language/LanguageProvider', () => ({ useLanguage: () => ({ currentLanguage: 'en' }) }));
vi.mock('@/lib/searchEngine', () => ({
  searchArticles: () => [], getAvailableThemes: () => ['all', 'Ancient India'], getSearchSuggestions: () => ['dharma'],
  exportSearchResults: () => '',
}));
vi.mock('@/lib/sanskritUtils', () => ({ isSanskritTerm: () => false, getSanskritContext: () => '' }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (k: string) => k, i18n: { language: 'en' } }) }));

import {
  DEVANAGARI_NOTE, MANY_NOTE, SITE_SEARCH_MARK, articleHref, countLabel, fold, hasDevanagari, highlightParts,
  mergeArticles, nameHref, searchWords, searchable, signInHref, termHref, verseHref, type ArticleItem, type SiteRow,
} from '@/lib/siteSearch';
import { atHref, nameHref as libraryNameHref } from '@/lib/corpusLibrary';
import { SearchResults } from '@/components/navigation/SearchResults';
import Search from '@/pages/Search';
import SanskritTerminology from '@/pages/sources/SanskritTerminology';

// the same words as tests/test_c33_site_search_pg_2026_12_18.py (PARITY)
const PARITY: [string, string][] = [
  ['Satīsar', 'satisar'], ['Kaśmīra', 'kasmira'], ['Ṛgveda', 'rgveda'], ['Kṛṣṇa', 'krsna'], ['Hiṅgulā', 'hingula'],
  ['Kārtavīrya', 'kartavirya'], ['Jalodbhava', 'jalodbhava'], ['Viṣṇu', 'visnu'], ['ṛṣi', 'rsi'], ['Śiva', 'siva'],
  ['The King of Kashmir', 'the king of kashmir'],
];

const base = { isLoading: false, roleChecked: true, isAdmin: false, isSuperAdmin: false, isResearcher: false,
  roles: [] as string[], refreshRoles: vi.fn(), signOut: vi.fn(() => Promise.resolve()) };
const SIGNED_OUT = { ...base, user: null };
const RESEARCHER = { ...base, user: { id: 'kan', email: 'kanika@example.org' }, isResearcher: true, roles: ['researcher'] };
const PLAIN = { ...base, user: { id: 'u9', email: 'someone@example.org' } };

const SITE_ROWS = [
  { kind: 'article', key: 'naga-compact', title: 'The Naga Compact', subtitle: 'Ancient India',
    snippet: '… the valley was the lake Satīsar until Kaśyapa drained it …', score: 0.1, total: 2 },
  { kind: 'article', key: 'satisar-note', title: 'Satisar, the lake of Kashmir', subtitle: 'Ancient India',
    snippet: 'A short note.', score: 0.6, total: 2 },
  { kind: 'term', key: 'satisar', title: 'Satīsar', subtitle: 'geography', snippet: 'The lake that was Kashmir.', score: 2, total: 1 },
];
const CORPUS_ROWS = [
  ...[3, 4, 6, 7].map((i) => ({ kind: 'verse', key: `hv:10.${i}`, title: 'Harivaṃśa', subtitle: `1.33.${i}`,
    snippet: `Kārtavīrya Arjuna, king of the Haihayas (${i}).`, score: 0.9, total: 457, doc_code: 'hv', page_no: 10, idx: i,
    verse_ref: `1.33.${i}`, iast: 'kārtavīryārjunaḥ haihayānāṃ rājā', mentions: null, texts: null })),
  { kind: 'name', key: 'Haihaya', title: 'Haihaya', subtitle: 'people', snippet: 'Also Haihayas', score: 2.1, total: 1,
    doc_code: null, page_no: null, idx: null, verse_ref: null, iast: null, mentions: 400, texts: 31 },
];

function mount(node: ReactElement, path = '/') {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <HelmetProvider>
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={[path]}>{node}</MemoryRouter>
      </QueryClientProvider>
    </HelmetProvider>,
  );
}

const corpusCalls = () => sb.calls.filter((c) => c.startsWith('corpus_reader_') && c !== 'corpus_reader_allowed');

beforeEach(() => {
  sb.byFn = { srangam_search_site: { data: SITE_ROWS, error: null }, corpus_reader_search_all: { data: CORPUS_ROWS, error: null } };
  sb.calls = []; sb.args = {}; sb.terms = [];
  hook.value = { results: [], isLoading: false, error: null };
  auth.value = SIGNED_OUT;
});

describe('the fold and the words, as the database makes them', () => {
  it('folds IAST and plain English the same way as public.srangam_fold', () => {
    expect(SITE_SEARCH_MARK).toBe('SITE_SEARCH_2026_12_18');
    for (const [w, want] of PARITY) {
      expect(fold(w)).toBe(want);
      expect(fold(w.normalize('NFD'))).toBe(want);
    }
    expect(searchWords('Kṛṣṇa, Arjuna & the  KING a')).toEqual(['krsna', 'arjuna', 'the', 'king']);
    expect(searchWords('a b c d e f g h i j k l')).toEqual([]);
    expect(searchWords(Array.from({ length: 20 }, (_, i) => `w${i}`).join(' '))).toHaveLength(8);
    expect(searchable('a')).toBe(false);
    expect(searchable(' Ś ')).toBe(false);
    expect(searchable('Śi')).toBe(true);
    expect(searchable('\u{1D538}')).toBe(false);                             // one character, two UTF-16 units
    expect(searchable('\u{1D538}\u{1D539}')).toBe(true);
    expect(hasDevanagari('ऋग्वेद')).toBe(true);
    expect(hasDevanagari('Ṛgveda')).toBe(false);
  });

  it('marks the words that start with a query word, folded, with no HTML', () => {
    const parts = highlightParts('Kārtavīrya Arjuna, the king of the Haihayas.', searchWords('arjuna haihaya'));
    expect(parts.filter((p) => p.mark).map((p) => p.text)).toEqual(['Arjuna', 'Haihayas']);
    expect(parts.map((p) => p.text).join('')).toBe('Kārtavīrya Arjuna, the king of the Haihayas.');
    expect(highlightParts('the lake Satīsar until', ['satisar']).filter((p) => p.mark).map((p) => p.text)).toEqual(['Satīsar']);
    expect(highlightParts('the lake Satīsar'.normalize('NFD'), ['satisar']).filter((p) => p.mark)).toHaveLength(1);
    expect(highlightParts('<b>x</b>', ['b'])).toEqual([{ text: '<', mark: false }, { text: 'b', mark: true },
      { text: '>x</', mark: false }, { text: 'b', mark: true }, { text: '>', mark: false }]);   // text stays text
    expect(highlightParts('', ['x'])).toEqual([]);
    expect(highlightParts('plain', [])).toEqual([{ text: 'plain', mark: false }]);
  });

  it('links: a verse as atHref makes it, a name, a term, an article; counts at the cap', () => {
    expect(verseHref({ doc_code: 'hv', page_no: 10, idx: 3 })).toBe(atHref('hv', '10.3'));
    expect(verseHref({ doc_code: 'hv', page_no: 10, idx: 3 })).toBe('/corpus/hv?at=10.3');
    expect(nameHref('Kārtavīrya Arjuna')).toBe(libraryNameHref('Kārtavīrya Arjuna'));
    expect(termHref('satisar')).toBe('/sources/sanskrit-terminology?q=satisar');
    expect(articleHref('naga-compact')).toBe('/articles/naga-compact');
    expect(countLabel(12)).toBe('12');
    expect(countLabel(1000)).toBe('1,000+');
    expect(countLabel(null)).toBe('0');
    expect(signInHref('ā'.repeat(150))).toBe(`/auth?next=${encodeURIComponent('/search')}`);   // past the sign-in page's 300
    expect(signInHref('Satisar')).toBe(`/auth?next=${encodeURIComponent('/search?query=Satisar')}`);
  });

  it('merges the article search with the folded one, never the same article twice', () => {
    const item = (o: Partial<ArticleItem>): ArticleItem => ({ id: 'x', title: 'X', excerpt: '', slug: '/x', theme: 't', tags: [],
      score: 50, matchType: 'title', source: 'json', ...o });
    const hookRows = [item({ id: 'db-1', slug: '/articles/naga-compact', title: 'The Naga Compact', source: 'database' }),
                      item({ id: 'satisar-lake', slug: '/satisar-lake', title: 'Satisar, the lake of Kashmir' })];
    const site = [...SITE_ROWS, { kind: 'article', key: 'haihaya-kings', title: 'Kings of the Narmadā', subtitle: 'Ancient India',
      snippet: 'The Haihaya kings.', score: 0, total: 3 }] as SiteRow[];
    const merged = mergeArticles(hookRows, site);
    expect(merged.map((a) => a.slug)).toEqual(['/articles/naga-compact', '/satisar-lake', '/articles/haihaya-kings']);
    expect(merged[2]).toMatchObject({ id: 'site:haihaya-kings', excerpt: 'The Haihaya kings.', theme: 'Ancient India', tags: [] });
    expect(mergeArticles([], site).map((a) => a.slug)).toEqual(['/articles/naga-compact', '/articles/satisar-note',
      '/articles/haihaya-kings']);
  });
});

describe('the header dropdown', () => {
  it('signed out: articles and terms, one quiet line for verses and names with Sign in, and no corpus request', async () => {
    mount(<SearchResults query="Satisar" onClose={() => undefined} />);
    const articles = await screen.findByRole('group', { name: 'Articles' });
    expect(within(articles).getAllByRole('link').map((a) => a.getAttribute('href')))
      .toEqual(['/articles/naga-compact', '/articles/satisar-note']);
    const terms = screen.getByRole('group', { name: 'Terms' });
    expect(within(terms).getByRole('link')).toHaveAttribute('href', '/sources/sanskrit-terminology?q=satisar');
    expect(screen.getByText(/Verses and names: for invited readers/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Sign in' })).toHaveAttribute('href', `/auth?next=${encodeURIComponent('/search?query=Satisar')}`);
    expect(screen.getByRole('link', { name: /See all results/ })).toHaveAttribute('href', '/search?query=Satisar');
    expect(screen.queryByRole('group', { name: 'Verses' })).toBeNull();
    expect(corpusCalls()).toEqual([]);
    expect(sb.calls).not.toContain('corpus_reader_allowed');
    expect(sb.args.srangam_search_site).toEqual({ q: 'Satisar', k: 3 });
    // the folded match is marked in the snippet, as text
    const marks = Array.from(articles.querySelectorAll('mark')).map((m) => m.textContent);
    expect(marks).toContain('Satīsar');
  });

  it('a reader: articles, verses, names and terms, three at most of each, with the reader links', async () => {
    auth.value = RESEARCHER;
    mount(<SearchResults query="Haihaya" onClose={() => undefined} />);
    const verses = await screen.findByRole('group', { name: 'Verses' });
    expect(within(verses).getAllByRole('link').map((a) => a.getAttribute('href'))).toEqual(
      ['/corpus/hv?at=10.3', '/corpus/hv?at=10.4', '/corpus/hv?at=10.6']);
    const names = screen.getByRole('group', { name: 'Names' });
    expect(within(names).getByRole('link')).toHaveAttribute('href', '/corpus/names/Haihaya');
    expect(within(names).getByText(/named 400 times in 31 texts/)).toBeInTheDocument();
    expect(screen.getByRole('group', { name: 'Articles' })).toBeInTheDocument();
    expect(screen.getByRole('group', { name: 'Terms' })).toBeInTheDocument();
    expect(screen.queryByText(/for invited readers/)).toBeNull();
    expect(sb.args.corpus_reader_search_all).toEqual({ q: 'Haihaya', k: 3 });
    expect(sb.calls).not.toContain('corpus_reader_allowed');      // a researcher reads by role, no question
  });

  it('many verses: the note to narrow them; Devanagari: the note to use Roman letters', async () => {
    auth.value = RESEARCHER;
    sb.byFn.corpus_reader_search_all = { data: CORPUS_ROWS.map((r) => ({ ...r, total: r.kind === 'verse' ? 1000 : r.total })), error: null };
    mount(<SearchResults query="king" onClose={() => undefined} />);
    const verses = await screen.findByRole('group', { name: 'Verses' });
    expect(within(verses).getByText(MANY_NOTE)).toBeInTheDocument();
    sb.byFn.srangam_search_site = { data: [], error: null };
    sb.byFn.corpus_reader_search_all = { data: [], error: null };
    mount(<SearchResults query="ऋग्वेद" onClose={() => undefined} />);
    expect(await screen.findByText(DEVANAGARI_NOTE)).toBeInTheDocument();
  });

  it('signed in but not a reader: asked once whether it may read, then no corpus search and no Sign in', async () => {
    auth.value = PLAIN;
    sb.byFn.corpus_reader_allowed = { data: false, error: null };
    mount(<SearchResults query="Haihaya" onClose={() => undefined} />);
    expect(await screen.findByText(/Verses and names: for invited readers/)).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Sign in' })).toBeNull();
    expect(corpusCalls()).toEqual([]);
  });

  it('a reader by role whom the database refuses: the quiet line, no verses, no error', async () => {
    auth.value = RESEARCHER;
    sb.byFn.corpus_reader_search_all = { data: null, error: { code: '42501', message: 'The working corpus is open to signed-in readers only.' } };
    mount(<SearchResults query="Haihaya" onClose={() => undefined} />);
    expect(await screen.findByText(/Verses and names: for invited readers/)).toBeInTheDocument();
    expect(screen.queryByRole('group', { name: 'Verses' })).toBeNull();
    expect(screen.getByRole('group', { name: 'Terms' })).toBeInTheDocument();
    expect(sb.calls).toContain('corpus_reader_search_all');
  });

  it('nothing found, and C33 not pasted yet: the article search alone, as before, with no error', async () => {
    sb.byFn.srangam_search_site = { data: [], error: null };
    mount(<SearchResults query="zzzz" onClose={() => undefined} />);
    expect(await screen.findByText('No results found for "zzzz"')).toBeInTheDocument();
    sb.byFn.srangam_search_site = { data: null, error: { code: 'PGRST202', message: 'Could not find the function public.srangam_search_site(k, q) in the schema cache' } };
    hook.value = { results: [{ id: 'db-1', title: 'Old result', excerpt: 'e', slug: '/articles/old', theme: 'T', tags: [],
      score: 10, matchType: 'title', source: 'database' }], isLoading: false, error: null };
    mount(<SearchResults query="yyyy" onClose={() => undefined} />);
    expect(await screen.findByRole('link', { name: /Old result/ })).toHaveAttribute('href', '/articles/old');
    expect(screen.queryByText(/could not/i)).toBeNull();
  });
});

describe('the /search page', () => {
  const page = (path: string) => mount(<Routes><Route path="/search" element={<Search />} /></Routes>, path);

  it('a reader: tabs with counts, the verses with the match marked and the IAST line, the tab in the address', async () => {
    auth.value = RESEARCHER;
    page('/search?query=Haihaya');
    expect(await screen.findByRole('tab', { name: 'Verses (457)' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /^All/ })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('tab', { name: /Articles \(2\)/ })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Names (1)' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Terms (1)' })).toBeInTheDocument();
    // All: a few of each kind
    expect(within(screen.getByRole('region', { name: 'Verses' })).getAllByRole('link')).toHaveLength(3);
    fireEvent.mouseDown(screen.getByRole('tab', { name: 'Verses (457)' }));
    await waitFor(() => expect(screen.getByRole('tab', { name: 'Verses (457)' })).toHaveAttribute('aria-selected', 'true'));
    const links = screen.getAllByRole('link', { name: 'Harivaṃśa' });
    expect(links.map((a) => a.getAttribute('href'))).toEqual(['/corpus/hv?at=10.3', '/corpus/hv?at=10.4', '/corpus/hv?at=10.6', '/corpus/hv?at=10.7']);
    const marks = Array.from(document.querySelectorAll('mark')).map((m) => m.textContent);
    expect(marks).toContain('Haihayas');
    expect(marks).toContain('haihayānāṃ');                                  // the IAST line, folded match
    expect(screen.getByText(/Showing 4 of 457/)).toBeInTheDocument();
    expect(sb.args.corpus_reader_search_all).toEqual({ q: 'Haihaya', k: 20 });
  });

  it('?tab=names opens the names; ?tab=terms the terms, each linked', async () => {
    auth.value = RESEARCHER;
    page('/search?query=Haihaya&tab=names');
    expect(await screen.findByRole('link', { name: 'Haihaya' })).toHaveAttribute('href', '/corpus/names/Haihaya');
    expect(screen.getByRole('tab', { name: 'Names (1)' })).toHaveAttribute('aria-selected', 'true');
  });

  it('signed out: no corpus request; the verses tab says who may read them, with Sign in', async () => {
    page('/search?query=Satisar&tab=verses');
    expect(await screen.findByText(/Verses and names: for invited readers/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Sign in' })).toHaveAttribute('href', `/auth?next=${encodeURIComponent('/search?query=Satisar')}`);
    expect(screen.getByRole('tab', { name: 'Verses' })).toBeInTheDocument();     // no count for verses
    await waitFor(() => expect(screen.getByRole('tab', { name: /Articles \(2\)/ })).toBeInTheDocument());
    fireEvent.mouseDown(screen.getByRole('tab', { name: 'Terms (1)' }));
    expect(await screen.findByRole('link', { name: 'Satīsar' })).toHaveAttribute('href', '/sources/sanskrit-terminology?q=satisar');
    expect(corpusCalls()).toEqual([]);
  });

  it('the article search keeps its results and its options; the folded articles come after, not twice', async () => {
    hook.value = { results: [{ id: 'db-1', title: 'The Naga Compact', excerpt: 'dek', slug: '/articles/naga-compact', theme: 'Ancient India',
      tags: ['kashmir'], readTime: 12, date: '2026-01-02', score: 80, matchType: 'title', source: 'database' }], isLoading: false, error: null };
    page('/search?query=Satisar&tab=articles');
    await waitFor(() => expect(screen.getByRole('tab', { name: /Articles \(2\)/ })).toBeInTheDocument());
    const titles = screen.getAllByRole('link').filter((a) => (a.getAttribute('href') ?? '').startsWith('/articles/'));
    expect(titles.map((a) => a.getAttribute('href'))).toEqual(['/articles/naga-compact', '/articles/satisar-note']);
    expect(screen.getByText('12 min read')).toBeInTheDocument();
  });

  it('nothing at all: the empty state, and the quiet line for verses and names', async () => {
    sb.byFn.srangam_search_site = { data: [], error: null };
    page('/search?query=zzzz');
    expect(await screen.findByText('No results found')).toBeInTheDocument();
    expect(screen.getByText(/Verses and names: for invited readers/)).toBeInTheDocument();
  });

  it('no query: the welcome state, and no search at all', () => {
    page('/search');
    expect(screen.getByText('Start Your Research')).toBeInTheDocument();
    expect(screen.getByPlaceholderText('Search articles, verses, names, terms')).toBeInTheDocument();
    expect(sb.calls.filter((c) => c.includes('search'))).toEqual([]);
  });
});

describe('the terminology page', () => {
  it('opens filtered to ?q=, and reads a term whose English is an object (as enrich-cultural-term writes it)', async () => {
    sb.terms = [
      { id: '1', term: 'satisar', display_term: 'Satīsar', module: 'geography', transliteration: 'Satīsar',
        translations: { en: { translation: 'The lake that was Kashmir', transliteration: 'Satīsar', etymology: 'sati + saras',
          culturalContext: 'Drained by Kaśyapa.' } }, etymology: { en: { root: 'not a text' } }, context: { en: 'In the Nīlamata.' },
        synonyms: ['Satisaras'], related_terms: [], usage_count: 1 },
      { id: '2', term: 'haihaya', display_term: 'Haihaya', module: 'dynasties', transliteration: 'Haihaya',
        translations: { en: { transliteration: 'Haihaya' } }, synonyms: [], related_terms: [], usage_count: 1 },
      { id: '3', term: 'dharma', display_term: 'Dharma', module: 'philosophy', transliteration: 'Dharma',
        translations: { en: 'Duty, right order' }, synonyms: [], related_terms: [], usage_count: 1 },
    ];
    mount(<Routes><Route path="/sources/sanskrit-terminology" element={<SanskritTerminology />} /></Routes>,
      '/sources/sanskrit-terminology?q=satisar');
    expect(screen.getByPlaceholderText(/Search terms/)).toHaveValue('satisar');
    expect(await screen.findByText('The lake that was Kashmir')).toBeInTheDocument();
    expect(screen.getByText('In the Nīlamata.')).toBeInTheDocument();
    expect(screen.queryByText('Etymology')).toBeNull();                      // an object is not shown as text
    expect(screen.queryByText('Duty, right order')).toBeNull();               // filtered out
    expect(sb.calls).toContain('from:srangam_cultural_terms');
  });

  it('every shape of the English filters without an error, and a term with no text says so', async () => {
    sb.terms = [
      { id: '2', term: 'haihaya', display_term: 'Haihaya', module: 'dynasties', transliteration: 'Haihaya',
        translations: { en: { transliteration: 'Haihaya' } }, synonyms: [], related_terms: [], usage_count: 0 },
      { id: '3', term: 'dharma', display_term: 'Dharma', module: 'philosophy', transliteration: 'Dharma',
        translations: { en: 'Duty, right order' }, synonyms: [], related_terms: [], usage_count: 0 },
      { id: '4', term: 'karma', display_term: 'Karma', module: 'philosophy', transliteration: 'Karma',
        translations: 'Action', etymology: 'not JSON {', context: '{"en": "Deeds and their fruit."}',
        synonyms: [], related_terms: [], usage_count: 0 },                     // JSON columns arriving as text
    ];
    mount(<Routes><Route path="/sources/sanskrit-terminology" element={<SanskritTerminology />} /></Routes>,
      '/sources/sanskrit-terminology?q=a');
    expect(await screen.findByText('Duty, right order')).toBeInTheDocument();
    expect(screen.getAllByText('Translation unavailable')).toHaveLength(2);  // Haihaya (an object), Karma (not JSON)
    expect(screen.getByText('Deeds and their fruit.')).toBeInTheDocument();  // text that is JSON is read as JSON
  });
});
