/**
 * The header's quick results - SITE_SEARCH_2026_12_18: articles, verses, names and terms, three of each, with or
 * without diacritics, and "See all results" (/search). Articles: the article search as before (useSearchArticles),
 * then the folded site search's articles it did not find (src/lib/siteSearch.ts, mergeArticles). Terms: the folded
 * site search. Verses and names: the working corpus, asked only when the account may read it (useCorpusAccess); to
 * anyone else one quiet line, with Sign in when signed out, and no corpus request at all.
 */
import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { Card, CardContent } from "@/components/ui/card";
import { TagChip } from "@/components/ui/TagChip";
import { useSearchArticles } from "@/hooks/useSearchArticles";
import { Loader2 } from "lucide-react";
import { useAuth } from "@/contexts/AuthContext";
import {
  DEVANAGARI_NOTE, MANY_NOTE, TOTAL_CAP, hasDevanagari, highlightParts, mergeArticles, nameHref, searchHref, signInHref,
  termHref, useSiteSearch, verseHref, type ArticleItem,
} from "@/lib/siteSearch";

interface SearchResultsProps {
  query: string;
  onClose: () => void;
}

const PER_GROUP = 3;

const times = (n: number, one: string, many: string) => `${n.toLocaleString("en-GB")} ${n === 1 ? one : many}`;

function Marked({ text, words }: { text: string | null | undefined; words: string[] }) {
  return (
    <>
      {highlightParts(text, words).map((p, i) =>
        p.mark ? <mark key={i} className="bg-amber-100 dark:bg-amber-900/50 text-foreground rounded px-0.5">{p.text}</mark>
               : <span key={i}>{p.text}</span>)}
    </>
  );
}

function Group({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div role="group" aria-label={label} className="py-1">
      <p className="px-3 pt-1 pb-0.5 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">{label}</p>
      {children}
    </div>
  );
}

export function SearchResults({ query, onClose }: SearchResultsProps) {
  const { results, isLoading } = useSearchArticles(query, { limit: 5 });
  const s = useSiteSearch(query, { k: PER_GROUP });
  const { user, isLoading: authLoading } = useAuth();
  const words = s.words;

  const articles: ArticleItem[] = mergeArticles(results, s.articles).slice(0, PER_GROUP);
  const verses = s.verses.slice(0, PER_GROUP);
  const names = s.names.slice(0, PER_GROUP);
  const terms = s.terms.slice(0, PER_GROUP);
  const nothing = articles.length + verses.length + names.length + terms.length === 0;
  const busy = isLoading || s.siteLoading || s.corpusLoading;
  // Signed out, or signed in without the corpus: one quiet line (once that is known), and no corpus request.
  const invited = s.checked && (!s.canRead || s.corpusRefused);
  const signedOut = !user && !authLoading;

  if (!query.trim() || query.trim().length < 2) return null;

  if (busy && nothing) {
    return (
      <div className="absolute top-full left-0 mt-1 z-50 w-[400px]">
        <Card className="bg-popover backdrop-blur-none border-border shadow-xl">
          <CardContent className="p-4 flex items-center gap-2">
            <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
            <p className="text-sm text-muted-foreground">Searching...</p>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="absolute top-full left-0 mt-1 z-50 w-[400px]">
      <Card className="bg-popover backdrop-blur-none border-border shadow-xl">
        <CardContent className="p-2 max-h-[420px] overflow-y-auto">
          {hasDevanagari(query) && (
            <p className="px-3 py-2 text-xs text-muted-foreground">{DEVANAGARI_NOTE}</p>
          )}
          {nothing && (
            <p className="p-2 text-sm text-muted-foreground">No results found for "{query}"</p>
          )}
          {articles.length > 0 && (
            <Group label="Articles">
              {articles.map((article) => (
                <Link
                  key={article.id}
                  to={article.slug}
                  onClick={onClose}
                  className="block px-3 py-2 hover:bg-muted rounded-md transition-colors"
                >
                  <div className="flex-1 min-w-0">
                    <h4 className="text-sm font-medium text-foreground line-clamp-1">
                      <Marked text={article.title} words={words} />
                    </h4>
                    <p className="text-xs text-muted-foreground mt-1 line-clamp-1">
                      <Marked text={article.excerpt} words={words} />
                    </p>
                    <div className="flex flex-wrap gap-1.5 mt-1.5 overflow-hidden max-h-7">
                      {article.theme && (
                        <TagChip variant="theme" className="text-xs">
                          {article.theme}
                        </TagChip>
                      )}
                      {article.tags.slice(0, 2).map(tag => (
                        <TagChip key={tag} className="text-xs">
                          {tag}
                        </TagChip>
                      ))}
                    </div>
                  </div>
                </Link>
              ))}
            </Group>
          )}
          {verses.length > 0 && (
            <Group label="Verses">
              {verses.map((v) => (
                <Link key={v.key} to={verseHref(v)} onClick={onClose}
                      className="block px-3 py-2 hover:bg-muted rounded-md transition-colors">
                  <p className="text-sm font-medium text-foreground line-clamp-1">
                    {v.title} <span className="text-xs font-normal text-muted-foreground">{v.subtitle}</span>
                  </p>
                  <p className="text-xs text-muted-foreground mt-1 line-clamp-2">
                    <Marked text={v.snippet ?? v.iast} words={words} />
                  </p>
                </Link>
              ))}
              {s.totals.verses >= TOTAL_CAP && <p className="px-3 pb-1 text-xs text-muted-foreground">{MANY_NOTE}</p>}
            </Group>
          )}
          {names.length > 0 && (
            <Group label="Names">
              {names.map((n) => (
                <Link key={n.key} to={nameHref(n.key)} onClick={onClose}
                      className="block px-3 py-2 hover:bg-muted rounded-md transition-colors">
                  <p className="text-sm font-medium text-foreground line-clamp-1">
                    <Marked text={n.title} words={words} />{" "}
                    <span className="text-xs font-normal text-muted-foreground">
                      {[n.subtitle, n.mentions != null ? `named ${times(n.mentions, "time", "times")} in ${times(n.texts ?? 0, "text", "texts")}` : null].filter(Boolean).join(" · ")}
                    </span>
                  </p>
                </Link>
              ))}
            </Group>
          )}
          {terms.length > 0 && (
            <Group label="Terms">
              {terms.map((t) => (
                <Link key={`${t.key}|${t.subtitle ?? ""}`} to={termHref(t.key)} onClick={onClose}
                      className="block px-3 py-2 hover:bg-muted rounded-md transition-colors">
                  <p className="text-sm font-medium text-foreground line-clamp-1">
                    <Marked text={t.title} words={words} />{" "}
                    <span className="text-xs font-normal text-muted-foreground">{t.subtitle}</span>
                  </p>
                  <p className="text-xs text-muted-foreground mt-1 line-clamp-1">
                    <Marked text={t.snippet} words={words} />
                  </p>
                </Link>
              ))}
            </Group>
          )}
          {invited && (
            <p className="px-3 py-2 text-xs text-muted-foreground">
              Verses and names: for invited readers
              {signedOut && (
                <>
                  {" · "}
                  <Link to={signInHref(query)} onClick={onClose} className="text-primary hover:underline">Sign in</Link>
                </>
              )}
            </p>
          )}
        </CardContent>
        <div className="border-t border-border px-3 py-2">
          <Link
            to={searchHref(query)}
            onClick={onClose}
            className="text-xs text-primary hover:underline"
          >
            See all results →
          </Link>
        </div>
      </Card>
    </div>
  );
}
