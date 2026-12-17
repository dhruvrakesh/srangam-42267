/**
 * SITE_CORPUS_MENU_2026_12_12 - the Corpus menu for everyone (asked 12 Dec: "should the Corpus menu (scholarly English,
 * list of texts) show to everyone, not only signed-in readers? - ok"). Signed out, and to an account that may not read
 * the corpus, each link carries the home page's mark ("Open to all", "For invited readers"); to a reader the menu is as
 * it was. A page for invited readers shows CorpusGate's "Sign in to read it" while signed out and asks nothing. The
 * Sitemap page lists /editions and /corpus/scholarly. Who reads is still the database's (corpus_reader_allowed()).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { HelmetProvider } from 'react-helmet-async';
import type { ReactElement } from 'react';

type Answer = { data: unknown; error: { code?: string; message: string } | null };
const sb = vi.hoisted(() => ({ byFn: {} as Record<string, Answer>, calls: [] as string[] }));
vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    rpc: (fn: string) => { sb.calls.push(fn); return Promise.resolve(sb.byFn[fn] ?? { data: null, error: null }); },
    functions: { invoke: (fn: string) => { sb.calls.push(fn); return Promise.resolve({ data: {}, error: null }); } },
  },
}));
const auth = vi.hoisted(() => ({ value: {} as Record<string, unknown> }));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => auth.value }));
// The header's heavier neighbours are not what is tested here.
vi.mock('@/components/navigation/SearchResults', () => ({ SearchResults: () => null }));
vi.mock('@/components/language/EnhancedLanguageSwitcher', () => ({ EnhancedLanguageSwitcher: () => null }));
vi.mock('@/components/ui/theme-toggle', () => ({ ThemeToggle: () => null }));

import { HeaderNav } from '@/components/navigation/HeaderNav';
import { CORPUS_LINKS, CORPUS_MENU_MARK, CorpusMobileLinks } from '@/components/navigation/CorpusMenu';
import Sitemap from '@/pages/Sitemap';
import CorpusScholarly from '@/pages/corpus/CorpusScholarly';

const NAV = {
  primary: [{ label: 'Articles', href: '/articles' }, { label: 'Editions', href: '/editions' }],
  utilities: { searchPlaceholder: 'Search', languages: ['en'], i18nOptions: { showIAST: false } },
};
const base = { isLoading: false, roleChecked: true, isAdmin: false, isSuperAdmin: false, isResearcher: false, roles: [] as string[],
  refreshRoles: vi.fn(), signOut: vi.fn(() => Promise.resolve()) };
const SIGNED_OUT = { ...base, user: null };
const RESEARCHER = { ...base, user: { id: 'kan', email: 'kanika@example.org' }, isResearcher: true, roles: ['researcher'] };
const PLAIN = { ...base, user: { id: 'u9', email: 'someone@example.org' } };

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

async function openMenu() {
  fireEvent.click(await screen.findByRole('button', { name: /Corpus/ }));
  return screen.findByRole('navigation', { name: 'The working corpus' });
}

beforeEach(() => {
  sb.byFn = {}; sb.calls = [];
  vi.stubGlobal('fetch', vi.fn(() => Promise.resolve({ json: () => Promise.resolve(NAV) })));
});
afterEach(() => { vi.unstubAllGlobals(); });

describe('the links and their marks', () => {
  it('open to all: the published texts and the scholarly editions; every other link is the working corpus', () => {
    expect(CORPUS_MENU_MARK).toBe('SITE_CORPUS_MENU_2026_12_12');
    expect(CORPUS_LINKS.filter((l) => l.open).map((l) => l.href).sort()).toEqual(['/editions', '/texts']);
    for (const l of CORPUS_LINKS.filter((x) => !x.open)) expect(l.href.startsWith('/corpus')).toBe(true);
    expect(CORPUS_LINKS.map((l) => l.href)).toEqual(expect.arrayContaining(['/corpus/scholarly', '/texts', '/editions']));
  });
});

describe('the header, signed out', () => {
  it('shows the Corpus menu, each link marked, says where to sign in, and asks the database nothing', async () => {
    auth.value = SIGNED_OUT;
    mount(<HeaderNav />);
    const nav = await openMenu();
    const scholarly = within(nav).getByRole('link', { name: /^Scholarly English/ });
    expect(scholarly).toHaveAttribute('href', '/corpus/scholarly');
    expect(within(scholarly).getByText('For invited readers')).toBeInTheDocument();
    const texts = within(nav).getByRole('link', { name: /^Published texts/ });
    expect(texts).toHaveAttribute('href', '/texts');
    expect(within(texts).getByText('Open to all')).toBeInTheDocument();
    expect(within(within(nav).getByRole('link', { name: /^Scholarly editions/ })).getByText('Open to all')).toBeInTheDocument();
    expect(within(nav).getAllByText('For invited readers')).toHaveLength(CORPUS_LINKS.filter((l) => !l.open).length);
    expect(within(nav).getAllByText('Open to all')).toHaveLength(2);
    expect(screen.queryByRole('link', { name: 'Corpus' })).toBeNull();   // the phone's tab stays for readers
    expect(sb.calls).toEqual([]);
    // The first item comes first, as before; the sign-in line after the items, its click counted like theirs.
    const links = within(nav.parentElement as HTMLElement).getAllByRole('link');
    expect(links[0]).toHaveAttribute('href', '/corpus');
    const signIn = screen.getByRole('link', { name: 'sign in' });
    expect(signIn).toHaveAttribute('href', '/auth');
    expect(links[links.length - 1]).toBe(signIn);
    const clicks: unknown[] = [];
    const on = (e: Event) => { clicks.push((e as CustomEvent).detail); };
    window.addEventListener('nav_click', on);
    fireEvent.click(signIn);
    window.removeEventListener('nav_click', on);
    expect(clicks).toContainEqual({ label: 'Sign in', href: '/auth' });
  });
});

describe('the header, signed in', () => {
  it('a researcher: the Corpus menu as before, no marks, no sign-in line, no question', async () => {
    auth.value = RESEARCHER;
    mount(<HeaderNav />);
    const nav = await openMenu();
    expect(within(nav).getByRole('link', { name: /^Scholarly English/ })).toHaveAttribute('href', '/corpus/scholarly');
    expect(within(nav).getByRole('link', { name: /^Published texts/ })).toHaveAttribute('href', '/texts');
    expect(screen.queryByText('For invited readers')).toBeNull();
    expect(screen.queryByText('Open to all')).toBeNull();
    expect(screen.queryByRole('link', { name: 'sign in' })).toBeNull();
    expect(screen.getByRole('link', { name: 'Corpus' })).toHaveAttribute('href', '/corpus');
    expect(sb.calls).not.toContain('corpus_reader_allowed');
  });

  it('an account the database lets read (asked once): no marks', async () => {
    auth.value = PLAIN;
    sb.byFn.corpus_reader_allowed = { data: true, error: null };
    mount(<HeaderNav />);
    await waitFor(() => expect(screen.getByRole('link', { name: 'Corpus' })).toBeInTheDocument());
    await openMenu();
    expect(screen.queryByText('For invited readers')).toBeNull();
    expect(sb.calls.filter((c) => c === 'corpus_reader_allowed')).toHaveLength(1);
  });

  it('an account the database does not let read: the menu, marked, with no sign-in line', async () => {
    auth.value = PLAIN;
    sb.byFn.corpus_reader_allowed = { data: false, error: null };
    mount(<HeaderNav />);
    await waitFor(() => expect(sb.calls).toContain('corpus_reader_allowed'));
    const nav = await openMenu();
    expect((await within(nav).findAllByText('For invited readers')).length).toBe(CORPUS_LINKS.filter((l) => !l.open).length);
    expect(screen.queryByRole('link', { name: 'sign in' })).toBeNull();
  });
});

describe("the phone's menu sheet section", () => {
  it('marked: the working corpus for invited readers, the editions open to all', () => {
    mount(<CorpusMobileLinks onItemClick={() => undefined} marked />);
    expect(within(screen.getByRole('link', { name: /^The working corpus/ })).getByText('For invited readers')).toBeInTheDocument();
    expect(within(screen.getByRole('link', { name: /^Scholarly editions/ })).getByText('Open to all')).toBeInTheDocument();
  });

  it('unmarked (a reader): as before', () => {
    mount(<CorpusMobileLinks onItemClick={() => undefined} />);
    expect(screen.getByRole('link', { name: 'The working corpus' })).toHaveAttribute('href', '/corpus');
    expect(screen.queryByText('For invited readers')).toBeNull();
  });
});

describe('a page for invited readers, signed out', () => {
  it('/corpus/scholarly: "Sign in to read it", back to the page after, and no question to the database', async () => {
    auth.value = SIGNED_OUT;
    mount(
      <Routes><Route path="/corpus/scholarly" element={<CorpusScholarly />} /></Routes>,
      '/corpus/scholarly',
    );
    const link = await screen.findByRole('link', { name: 'Sign in to read it' });
    expect(link).toHaveAttribute('href', '/auth?next=%2Fcorpus%2Fscholarly');
    expect(screen.getByText('The working corpus')).toBeInTheDocument();
    expect(sb.calls).toEqual([]);
  });
});

describe('the Sitemap page', () => {
  it('lists the scholarly editions and the scholarly English beside the Sanskrit texts', () => {
    auth.value = SIGNED_OUT;
    mount(<Sitemap />, '/sitemap');
    expect(screen.getByRole('link', { name: 'Sanskrit Texts' })).toHaveAttribute('href', '/texts');
    expect(screen.getByRole('link', { name: 'Scholarly Editions' })).toHaveAttribute('href', '/editions');
    expect(screen.getByRole('link', { name: 'Scholarly English (for invited readers)' })).toHaveAttribute('href', '/corpus/scholarly');
  });
});
