/**
 * The working corpus in the site's navigation - NAV_RBAC_2026_10_10.
 *
 * The header's "Corpus" menu on a wide screen and a section of the menu sheet on a phone; the
 * phone's bottom bar has a "Corpus" tab for those who may read it (useCorpusAccess). Learn (the
 * quests that teach every tool) is in each of them. The same links as the corpus's own tabs
 * (CorpusNav), with a line on what each is for.
 *
 * SITE_CORPUS_MENU_2026_12_12 (asked 12 Dec: "should the Corpus menu show to everyone, not only
 * signed-in readers? - ok"): the menu and the sheet's section are shown to everyone. To one who may
 * not read the corpus (signed out, or signed in and not a reader, once that is known) each link
 * carries the home page's mark (CorpusStartSection): "Open to all" (the published texts, the
 * scholarly editions) or "For invited readers" (the working corpus, whose pages show CorpusGate's
 * "Sign in to read it" while signed out, and CorpusRefused to an account that is not a reader).
 * Nothing here decides who reads: the database does (corpus_reader_allowed()), as before. No new
 * request: the marks use the answer useCorpusAccess already has.
 */
import { Link } from 'react-router-dom';
import { ChevronDown } from 'lucide-react';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

export interface CorpusLink {
  label: string;
  href: string;
  desc: string;
  /** SITE_CORPUS_MENU_2026_12_12: open to everyone, signed in or not (the others need a reader's sign-in). */
  open?: boolean;
}

export const CORPUS_LINKS: readonly CorpusLink[] = [
  { label: 'Library', href: '/corpus', desc: 'Every text on the translation desk: Sanskrit, IAST, English and Hindi' },
  // SCHOLAR_SITE_2026_10_25
  { label: 'Scholarly English', href: '/corpus/scholarly', desc: 'Every text with a scholarly English: read as prose, or verse by verse beside the Sanskrit' },
  { label: 'Stories', href: '/corpus/stories', desc: 'Episodes retold from the texts, each line cited' },
  { label: 'Names', href: '/corpus/names', desc: 'People, places and things, and where they appear' },
  // INDEX_SITE_2026_10_25
  { label: 'Genealogies', href: '/corpus/genealogies', desc: 'The lines of descent of the Purana, Mahabharata and Vedic indexes, each step with its verse' },
  { label: 'Pictures', href: '/corpus/images', desc: 'Pictures drawn for passages and stories' },
  { label: 'Graphic novels', href: '/corpus/novels', desc: 'Approved stories told again page by page' },
  { label: "Researchers' Corner", href: '/corpus/corner', desc: 'Ask the desk for stories, pictures and novels; make anthologies' },
  { label: 'Learn', href: '/corpus/learn', desc: 'Short quests that teach every tool, with XP, levels and badges' },
  { label: 'Published texts', href: '/texts', desc: 'The texts reviewed and published to everyone', open: true },
  // EDITIONS_SITE_2026_10_18
  { label: 'Scholarly editions', href: '/editions', desc: 'The Sanskrit with a scholarly English and notes, open to everyone', open: true },
];

export const CORPUS_MENU_MARK = 'SITE_CORPUS_MENU_2026_12_12';

/** SITE_CORPUS_MENU_2026_12_12: the mark of the home page's "Start here" doors (CorpusStartSection), its words and colours. */
export function AccessMark({ open = false }: { open?: boolean }) {
  return (
    <span
      className={cn(
        'inline-block rounded border px-2 py-0.5 text-xs',
        open ? 'border-emerald-600/40 text-emerald-800 dark:text-emerald-300' : 'border-amber-500/40 text-amber-800 dark:text-amber-300',
      )}
    >
      {open ? 'Open to all' : 'For invited readers'}
    </span>
  );
}

/** The header's menu (wide screens). */
export function CorpusMenu({
  onItemClick,
  marked = false,
  signIn = false,
}: {
  onItemClick?: (label: string, href?: string) => void;
  /** SITE_CORPUS_MENU_2026_12_12: mark each link (this account may not read the corpus). */
  marked?: boolean;
  /** SITE_CORPUS_MENU_2026_12_12: signed out: say, after the links, where the pages for invited readers open. */
  signIn?: boolean;
}) {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          variant="ghost"
          size="sm"
          className="gap-1"
          onClick={() => {
            window.dispatchEvent(new CustomEvent('menu_open', { detail: { menu: 'Corpus' } }));
          }}
        >
          Corpus
          <ChevronDown className="h-4 w-4" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-[680px] p-4" align="start">
        <div className="mb-3 text-sm text-muted-foreground">
          The working corpus, open to invited researchers and the editors.
        </div>
        <nav aria-label="The working corpus" className="grid grid-cols-2 gap-2">
          {CORPUS_LINKS.map((l) => (
            <Link
              key={l.href}
              to={l.href}
              className={cn(
                'block rounded-lg px-3 py-2 hover:bg-accent hover:text-accent-foreground',
                'focus:bg-accent focus:text-accent-foreground focus:outline-none',
              )}
              onClick={() => onItemClick?.(l.label, l.href)}
            >
              <div className="text-sm font-medium">{l.label}</div>
              <div className="text-xs text-muted-foreground mt-1">{l.desc}</div>
              {marked && <div className="mt-2"><AccessMark open={l.open} /></div>}
            </Link>
          ))}
        </nav>
        {signIn && (
          <div className="mt-3 text-sm text-muted-foreground">
            The pages for invited readers open once you{' '}
            <Link to="/auth" className="text-primary hover:underline" onClick={() => onItemClick?.('Sign in', '/auth')}>
              sign in
            </Link>{' '}
            with an invitation.
          </div>
        )}
      </PopoverContent>
    </Popover>
  );
}

/** The menu sheet's section (phones). */
export function CorpusMobileLinks({ onItemClick, marked = false }: { onItemClick: () => void; marked?: boolean }) {
  return (
    <div className="pt-4 border-t border-border">
      <Link
        to="/corpus"
        className="block px-3 py-2 rounded-md hover:bg-accent hover:text-accent-foreground font-medium"
        onClick={onItemClick}
      >
        The working corpus
        {marked && <span className="ml-2 align-middle"><AccessMark /></span>}
      </Link>
      <div className="ml-4 mt-1 space-y-1">
        {CORPUS_LINKS.filter((l) => l.href !== '/corpus').map((l) => (
          <Link
            key={l.href}
            to={l.href}
            className="block px-3 py-1 rounded text-sm hover:bg-accent/50 hover:text-accent-foreground"
            onClick={onItemClick}
          >
            {l.label}
            {marked && <span className="ml-2 align-middle"><AccessMark open={l.open} /></span>}
          </Link>
        ))}
      </div>
    </div>
  );
}
