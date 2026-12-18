/**
 * /search - SITE_SEARCH_2026_12_18: one search for the whole site, in tabs All | Articles | Verses | Names | Terms with
 * their counts, with or without diacritics. Articles: the article search as before (useSearchArticles, with the
 * advanced options and the theme filter), then the folded site search's articles it did not find (with "All Fields"
 * and without Boolean search only, so the advanced options mean what they meant). Terms: the folded site search.
 * Verses and names: the working corpus, for invited readers only (useCorpusAccess; no corpus request for anyone else).
 * The tab is kept in the address (?tab=).
 */
import React, { useState, useEffect, useMemo } from "react";
import { Link, useSearchParams, useLocation } from "react-router-dom";
import { Search as SearchIcon, Filter, Download, BookOpen, Highlighter, Settings, Brain, Loader2 } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { searchArticles, getAvailableThemes, getSearchSuggestions, exportSearchResults } from "@/lib/searchEngine";
import { isSanskritTerm, getSanskritContext } from "@/lib/sanskritUtils";
import { useLanguage } from "@/components/language/LanguageProvider";
import { useSearchArticles } from "@/hooks/useSearchArticles";
import { Helmet } from "react-helmet-async";
import { useAuth } from "@/contexts/AuthContext";
import {
  countLabel, DEVANAGARI_NOTE, hasDevanagari, highlightParts, mergeArticles, nameHref, SEARCH_TABS, signInHref, termHref,
  TOTAL_CAP, useSiteSearch, verseHref, type ArticleItem, type CorpusRow, type SearchTab, type SiteRow,
} from "@/lib/siteSearch";

const isTab = (t: string | null): t is SearchTab => !!t && (SEARCH_TABS as readonly string[]).includes(t);
const IN_ALL = 3;

function Marked({ text, words }: { text: string | null | undefined; words: string[] }) {
  return (
    <>
      {highlightParts(text, words).map((p, i) =>
        p.mark ? <mark key={i} className="bg-amber-100 dark:bg-amber-900/50 text-foreground rounded px-0.5">{p.text}</mark>
               : <span key={i}>{p.text}</span>)}
    </>
  );
}

const times = (n: number, one: string, many: string) => `${n.toLocaleString("en-GB")} ${n === 1 ? one : many}`;

type Lang = ReturnType<typeof useLanguage>["currentLanguage"];

function ArticleCard({ article, words, currentLanguage }: { article: ArticleItem; words: string[]; currentLanguage: Lang }) {
  return (
    <Card className="group hover:shadow-lg transition-shadow">
      <CardHeader>
        <CardTitle className="text-lg">
          <a href={article.slug} className="hover:text-primary">
            <Marked text={article.title} words={words} />
          </a>
        </CardTitle>
        {article.score ? (
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            <Badge variant="outline" className="text-xs">
              {article.matchType === 'cultural-term' && '🕉️ Cultural Term'}
              {article.matchType === 'content' && '📄 Content Match'}
              {article.matchType === 'title' && '🎯 Title Match'}
              {article.matchType === 'tag' && '🏷️ Tag Match'}
            </Badge>
            <span>Score: {article.score}</span>
          </div>
        ) : null}
      </CardHeader>
      <CardContent>
        <p className="text-muted-foreground text-sm mb-4 line-clamp-3">
          <Marked text={article.excerpt} words={words} />
        </p>

        {/* Show matched content context */}
        {article.matchedContent && article.matchedContent.length > 0 && (
          <div className="mb-4 p-2 bg-muted/50 rounded-md">
            <div className="flex items-center gap-1 mb-1">
              <Highlighter className="h-3 w-3" />
              <span className="text-xs font-medium">Match found:</span>
              {article.matchedContent[0].language !== 'en' && (
                <Badge variant="outline" className="text-xs ml-auto">
                  {article.matchedContent[0].language.toUpperCase()}
                </Badge>
              )}
            </div>
            <p className="text-xs text-muted-foreground line-clamp-2">
              {article.matchedContent[0].context}
            </p>
            {/* Sanskrit context */}
            {isSanskritTerm(article.matchedContent[0].text) && (
              <div className="mt-1 text-xs text-primary/70">
                🕉️ {getSanskritContext(article.matchedContent[0].text, currentLanguage) || "Sanskrit/IAST term"}
              </div>
            )}
          </div>
        )}

        <div className="flex items-center justify-between text-xs text-muted-foreground">
          <div className="flex items-center gap-2">
            {article.theme && <Badge variant="outline">{article.theme}</Badge>}
            {article.readTime ? <span>{article.readTime} min read</span> : null}
          </div>
          {article.date ? <span>{new Date(article.date).toLocaleDateString()}</span> : null}
        </div>
        <div className="flex flex-wrap gap-1 mt-2">
          {article.tags.slice(0, 3).map((tag, index) => (
            <Badge key={`${article.id}-tag-${index}`} variant="secondary" className="text-xs">
              {tag}
            </Badge>
          ))}
        </div>
      </CardContent>
    </Card>
  );
}

function VerseItem({ v, words }: { v: CorpusRow; words: string[] }) {
  return (
    <Card>
      <CardContent className="pt-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <Link to={verseHref(v)} className="font-medium text-foreground hover:text-primary">{v.title}</Link>
          <span className="text-xs text-muted-foreground">{v.subtitle}</span>
        </div>
        {v.snippet && <p className="mt-2 text-sm text-foreground"><Marked text={v.snippet} words={words} /></p>}
        {v.iast && <p className="mt-1 text-sm italic text-muted-foreground"><Marked text={v.iast} words={words} /></p>}
      </CardContent>
    </Card>
  );
}

function NameItem({ n, words }: { n: CorpusRow; words: string[] }) {
  return (
    <Card>
      <CardContent className="pt-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <Link to={nameHref(n.key)} className="font-medium text-foreground hover:text-primary"><Marked text={n.title} words={words} /></Link>
          <span className="text-xs text-muted-foreground">
            {[n.subtitle, n.mentions != null ? `named ${times(n.mentions, "time", "times")} in ${times(n.texts ?? 0, "text", "texts")}` : null].filter(Boolean).join(" · ")}
          </span>
        </div>
        {n.snippet && <p className="mt-2 text-sm text-muted-foreground"><Marked text={n.snippet} words={words} /></p>}
      </CardContent>
    </Card>
  );
}

function TermItem({ t, words }: { t: SiteRow; words: string[] }) {
  return (
    <Card>
      <CardContent className="pt-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <Link to={termHref(t.key)} className="font-medium text-foreground hover:text-primary"><Marked text={t.title} words={words} /></Link>
          <span className="text-xs text-muted-foreground">{t.subtitle}</span>
        </div>
        {t.snippet && <p className="mt-2 text-sm text-muted-foreground"><Marked text={t.snippet} words={words} /></p>}
      </CardContent>
    </Card>
  );
}

function Invited({ query, signedOut }: { query: string; signedOut: boolean }) {
  return (
    <p className="text-sm text-muted-foreground">
      Verses and names: for invited readers
      {signedOut && (
        <>
          {" · "}
          <Link to={signInHref(query)} className="text-primary hover:underline">Sign in</Link>
        </>
      )}
    </p>
  );
}

function More({ shown, total, onMore }: { shown: number; total: number; onMore?: () => void }) {
  if (total <= shown) return null;
  return (
    <p className="text-xs text-muted-foreground mt-3">
      Showing {shown} of {countLabel(total)}.{" "}
      {onMore ? (
        <button type="button" onClick={onMore} className="text-primary hover:underline">See them all</button>
      ) : total >= TOTAL_CAP ? "Add a word to narrow it." : null}
    </p>
  );
}

export default function Search() {
  const [searchParams, setSearchParams] = useSearchParams();
  const location = useLocation();
  const { currentLanguage } = useLanguage();
  const [query, setQuery] = useState(searchParams.get("query") || "");
  const [selectedTheme, setSelectedTheme] = useState<string>("all");
  const tabParam = searchParams.get("tab");
  const [activeTab, setActiveTab] = useState<SearchTab>(isTab(tabParam) ? tabParam : "all");
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [searchField, setSearchField] = useState<'all' | 'title' | 'content' | 'tags' | 'cultural-terms'>('all');
  const [useBoolean, setUseBoolean] = useState(false);
  const [minScore, setMinScore] = useState(10);
  const { user, isLoading: authLoading } = useAuth();

  // Update query from URL on mount and when URL changes
  useEffect(() => {
    const urlQuery = searchParams.get("query");
    if (urlQuery && urlQuery !== query) {
      setQuery(urlQuery);
    }
  }, [location, searchParams]);

  // SITE_SEARCH_2026_12_18: the tab follows the address (the header's "See all results" opens All)
  useEffect(() => {
    setActiveTab(isTab(tabParam) ? tabParam : "all");
  }, [tabParam]);

  // Update URL when query changes (the tab is kept)
  const updateSearchParams = (newQuery: string) => {
    setQuery(newQuery);
    if (newQuery.trim()) {
      setSearchParams(activeTab !== "all" ? { query: newQuery, tab: activeTab } : { query: newQuery });
    } else {
      setSearchParams({});
    }
  };

  const changeTab = (value: string) => {
    const t: SearchTab = isTab(value) ? value : "all";
    setActiveTab(t);
    const next = new URLSearchParams(searchParams);
    if (t === "all") next.delete("tab"); else next.set("tab", t);
    setSearchParams(next, { replace: true });
  };

  // Server-side full-text search + JSON merge via unified hook
  const { results: searchResults, isLoading: isLoadingDb } = useSearchArticles(query, {
    theme: selectedTheme,
    minScore,
    useBoolean,
    searchField,
    enabled: !!query.trim(),
  });

  // SITE_SEARCH_2026_12_18: articles, terms, and (for invited readers) verses and names, folded
  const site = useSiteSearch(query, { k: 20, enabled: !!query.trim() });
  const words = site.words;
  const plainSearch = searchField === "all" && !useBoolean;
  const articleResults = useMemo(
    () => mergeArticles(searchResults, plainSearch
      ? site.articles.filter((r) => selectedTheme === "all" || r.subtitle === selectedTheme) : []),
    [searchResults, site.articles, plainSearch, selectedTheme],
  );
  const reader = site.canRead && !site.corpusRefused;
  const invited = site.checked && !reader;
  const signedOut = !user && !authLoading;
  const busy = isLoadingDb || site.siteLoading || site.corpusLoading;
  const counts = {
    articles: articleResults.length,
    verses: reader ? site.totals.verses : 0,
    names: reader ? site.totals.names : 0,
    terms: site.totals.terms,
  };
  const allCount = counts.articles + counts.verses + counts.names + counts.terms;
  const capped = counts.verses >= TOTAL_CAP || counts.names >= TOTAL_CAP || counts.terms >= TOTAL_CAP;
  const nothing = articleResults.length + site.terms.length + (reader ? site.verses.length + site.names.length : 0) === 0;

  // Available themes for filtering
  const themes = useMemo(() => {
    return getAvailableThemes();
  }, []);

  // Search suggestions
  const suggestions = useMemo(() => {
    return getSearchSuggestions(currentLanguage);
  }, [currentLanguage]);

  // Handle export
  const handleExport = (format: 'json' | 'csv') => {
    const exportData = exportSearchResults(articleResults.map(r => ({
      article: { 
        id: r.id, 
        title: { en: r.title }, 
        dek: { en: r.excerpt }, 
        content: { en: '' }, 
        tags: r.tags.map(tag => ({ en: tag })),
        metadata: {}
      },
      metadata: { theme: r.theme, readTime: r.readTime, author: r.author, date: r.date },
      matchedContent: r.matchedContent || [],
      matchedLanguage: currentLanguage,
      score: r.score || 0,
      matchType: (r.matchType || 'content') as 'content' | 'cultural-term' | 'tag' | 'theme' | 'title'
    })), format);
    
    const blob = new Blob([exportData], { type: format === 'csv' ? 'text/csv' : 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `search-results-${new Date().toISOString().split('T')[0]}.${format}`;
    a.click();
    URL.revokeObjectURL(url);
  };

  // Check if query contains Sanskrit terms
  const hasSanskritTerms = query.split(' ').some(term => isSanskritTerm(term));

  return (
    <div className="min-h-screen bg-background">
      <Helmet>
        <title>Search the Srangam Archive — Articles, Terms & Sources</title>
        <meta name="description" content="Full-text search across Srangam's scholarly articles, Sanskrit cultural terms, tags, and primary sources on Indian Ocean world history." />
        <link rel="canonical" href="https://srangam.nartiang.org/search" />
        <meta property="og:title" content="Search the Srangam Archive" />
        <meta property="og:description" content="Full-text search across scholarly articles, Sanskrit cultural terms, and primary sources." />
        <meta property="og:url" content="https://srangam.nartiang.org/search" />
        <meta property="og:type" content="website" />
        <meta property="og:image" content="https://srangam.nartiang.org/brand/og-image.png" />
      </Helmet>
      {/* Hero Section */}
      <div className="bg-gradient-to-b from-muted/30 to-background border-b">
        <div className="container mx-auto px-4 py-8">
          <div className="max-w-4xl mx-auto text-center">
            <h1 className="text-3xl font-bold text-foreground mb-4">
              Search Archives
            </h1>
            <p className="text-lg text-muted-foreground mb-8">
              Explore articles, cultural terms, and research across the Indian Ocean world
            </p>
            
            {/* Search Input */}
            <div className="space-y-4 max-w-2xl mx-auto">
              <div className="relative">
                <SearchIcon className="absolute left-3 top-1/2 transform -translate-y-1/2 text-muted-foreground h-5 w-5" />
                <Input
                  type="search"
                  placeholder={useBoolean ? "Try: Muziris AND monsoon, Sanskrit OR dharma" : "Search articles, verses, names, terms"}
                  value={query}
                  onChange={(e) => updateSearchParams(e.target.value)}
                  className="pl-10 pr-12 py-3 text-lg"
                  aria-label="Search"
                  autoFocus
                />
                {hasSanskritTerms && (
                  <Brain className="absolute right-3 top-1/2 transform -translate-y-1/2 text-primary h-5 w-5" />
                )}
              </div>
              
              {/* Advanced Search Toggle */}
              <Collapsible open={showAdvanced} onOpenChange={setShowAdvanced}>
                <CollapsibleTrigger asChild>
                  <Button variant="ghost" size="sm" className="text-muted-foreground">
                    <Settings className="h-4 w-4 mr-2" />
                    Advanced Search
                  </Button>
                </CollapsibleTrigger>
                <CollapsibleContent className="mt-4 p-4 border rounded-lg bg-muted/30">
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                    <div className="space-y-2">
                      <Label htmlFor="search-field">Search in:</Label>
                      <Select value={searchField} onValueChange={(value: any) => setSearchField(value)}>
                        <SelectTrigger id="search-field">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="all">All Fields</SelectItem>
                          <SelectItem value="title">Titles Only</SelectItem>
                          <SelectItem value="content">Content Only</SelectItem>
                          <SelectItem value="tags">Tags Only</SelectItem>
                          <SelectItem value="cultural-terms">Cultural Terms</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                    
                    <div className="space-y-2">
                      <Label htmlFor="min-score">Min. Relevance:</Label>
                      <Select value={minScore.toString()} onValueChange={(value) => setMinScore(parseInt(value))}>
                        <SelectTrigger id="min-score">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="5">Low (5)</SelectItem>
                          <SelectItem value="10">Medium (10)</SelectItem>
                          <SelectItem value="20">High (20)</SelectItem>
                          <SelectItem value="50">Very High (50)</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                    
                    <div className="space-y-2">
                      <div className="flex items-center space-x-2">
                        <Switch id="boolean-search" checked={useBoolean} onCheckedChange={setUseBoolean} />
                        <Label htmlFor="boolean-search">Boolean Search (AND, OR, NOT)</Label>
                      </div>
                    </div>
                  </div>
                </CollapsibleContent>
              </Collapsible>
            </div>
          </div>
        </div>
      </div>

      {/* Results Section */}
      <div className="container mx-auto px-4 py-8">
        <div className="max-w-6xl mx-auto">
          
          {/* Filters & Results Count */}
          {query.trim() && (
            <div className="flex flex-wrap items-center justify-between gap-2 mb-6">
              <div className="flex items-center gap-4">
              <p className="text-sm text-muted-foreground">
                  {busy ? <Loader2 className="inline h-3 w-3 animate-spin mr-1" /> : null}
                  {allCount.toLocaleString("en-GB")}{capped ? "+" : ""} results for "{query}"
                </p>
                {articleResults.length > 0 && (
                  <Badge variant="outline" className="text-xs">
                    {selectedTheme === "all" ? "All Themes" : selectedTheme}
                  </Badge>
                )}
              </div>
              
              <div className="flex items-center gap-2">
                <Select value={selectedTheme} onValueChange={setSelectedTheme}>
                  <SelectTrigger className="w-[180px]">
                    <Filter className="h-4 w-4 mr-2" />
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {themes.map(theme => (
                      <SelectItem key={theme} value={theme}>
                        {theme === "all" ? "All Themes" : theme}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                
                {articleResults.length > 0 && (
                  <div className="flex gap-2">
                    <Button variant="outline" size="sm" onClick={() => handleExport('csv')}>
                      <Download className="h-4 w-4 mr-2" />
                      CSV
                    </Button>
                    <Button variant="outline" size="sm" onClick={() => handleExport('json')}>
                      <Download className="h-4 w-4 mr-2" />
                      JSON
                    </Button>
                  </div>
                )}
              </div>
            </div>
          )}

          {hasDevanagari(query) && (
            <p className="mb-4 text-sm text-muted-foreground" role="status">{DEVANAGARI_NOTE}</p>
          )}

          {(site.siteError || site.corpusError) && query.trim() && (
            <p className="mb-4 text-xs text-muted-foreground" role="status">
              {site.siteError ? "Terms and the folded article search could not answer just now. " : ""}
              {site.corpusError ? "Verses and names could not be searched just now." : ""}
            </p>
          )}

          {/* Search Results */}
          {query.trim() ? (
            !nothing || busy ? (
              <Tabs value={activeTab} onValueChange={changeTab} className="w-full">
                <TabsList className="w-full justify-start overflow-x-auto">
                  <TabsTrigger value="all">All ({allCount.toLocaleString("en-GB")}{capped ? "+" : ""})</TabsTrigger>
                  <TabsTrigger value="articles" className="flex items-center gap-2">
                    <BookOpen className="h-4 w-4" />
                    Articles ({counts.articles})
                  </TabsTrigger>
                  <TabsTrigger value="verses">Verses{reader ? ` (${countLabel(counts.verses)})` : ""}</TabsTrigger>
                  <TabsTrigger value="names">Names{reader ? ` (${countLabel(counts.names)})` : ""}</TabsTrigger>
                  <TabsTrigger value="terms">Terms ({countLabel(counts.terms)})</TabsTrigger>
                </TabsList>

                <TabsContent value="all" className="mt-6 space-y-8">
                  {nothing && busy && <p className="text-sm text-muted-foreground">Searching...</p>}
                  {articleResults.length > 0 && (
                    <section aria-label="Articles">
                      <h2 className="font-serif text-lg font-semibold text-foreground mb-3">Articles</h2>
                      <div className="grid gap-6 md:grid-cols-2 lg:grid-cols-3">
                        {articleResults.slice(0, IN_ALL).map((article) => (
                          <ArticleCard key={article.id} article={article} words={words} currentLanguage={currentLanguage} />
                        ))}
                      </div>
                      <More shown={Math.min(IN_ALL, articleResults.length)} total={articleResults.length} onMore={() => changeTab("articles")} />
                    </section>
                  )}
                  {reader && site.verses.length > 0 && (
                    <section aria-label="Verses">
                      <h2 className="font-serif text-lg font-semibold text-foreground mb-3">Verses</h2>
                      <div className="space-y-3">
                        {site.verses.slice(0, IN_ALL).map((v) => <VerseItem key={v.key} v={v} words={words} />)}
                      </div>
                      <More shown={Math.min(IN_ALL, site.verses.length)} total={counts.verses} onMore={() => changeTab("verses")} />
                    </section>
                  )}
                  {reader && site.names.length > 0 && (
                    <section aria-label="Names">
                      <h2 className="font-serif text-lg font-semibold text-foreground mb-3">Names</h2>
                      <div className="space-y-3">
                        {site.names.slice(0, IN_ALL).map((n) => <NameItem key={n.key} n={n} words={words} />)}
                      </div>
                      <More shown={Math.min(IN_ALL, site.names.length)} total={counts.names} onMore={() => changeTab("names")} />
                    </section>
                  )}
                  {site.terms.length > 0 && (
                    <section aria-label="Terms">
                      <h2 className="font-serif text-lg font-semibold text-foreground mb-3">Terms</h2>
                      <div className="space-y-3">
                        {site.terms.slice(0, IN_ALL).map((t) => <TermItem key={`${t.key}|${t.subtitle ?? ""}`} t={t} words={words} />)}
                      </div>
                      <More shown={Math.min(IN_ALL, site.terms.length)} total={counts.terms} onMore={() => changeTab("terms")} />
                    </section>
                  )}
                  {invited && <Invited query={query} signedOut={signedOut} />}
                </TabsContent>

                <TabsContent value="articles" className="mt-6">
                  {articleResults.length > 0 ? (
                    <div className="grid gap-6 md:grid-cols-2 lg:grid-cols-3">
                      {articleResults.map((article) => (
                        <ArticleCard key={article.id} article={article} words={words} currentLanguage={currentLanguage} />
                      ))}
                    </div>
                  ) : (
                    <p className="text-sm text-muted-foreground">{busy ? "Searching..." : "No articles match."}</p>
                  )}
                </TabsContent>

                <TabsContent value="verses" className="mt-6">
                  {reader ? (
                    site.verses.length > 0 ? (
                      <>
                        <div className="space-y-3">
                          {site.verses.map((v) => <VerseItem key={v.key} v={v} words={words} />)}
                        </div>
                        <More shown={site.verses.length} total={counts.verses} />
                      </>
                    ) : (
                      <p className="text-sm text-muted-foreground">{site.corpusLoading ? "Searching..." : "No verses match."}</p>
                    )
                  ) : (
                    <Invited query={query} signedOut={signedOut} />
                  )}
                </TabsContent>

                <TabsContent value="names" className="mt-6">
                  {reader ? (
                    site.names.length > 0 ? (
                      <>
                        <div className="space-y-3">
                          {site.names.map((n) => <NameItem key={n.key} n={n} words={words} />)}
                        </div>
                        <More shown={site.names.length} total={counts.names} />
                      </>
                    ) : (
                      <p className="text-sm text-muted-foreground">{site.corpusLoading ? "Searching..." : "No names match."}</p>
                    )
                  ) : (
                    <Invited query={query} signedOut={signedOut} />
                  )}
                </TabsContent>

                <TabsContent value="terms" className="mt-6">
                  {site.terms.length > 0 ? (
                    <>
                      <div className="space-y-3">
                        {site.terms.map((t) => <TermItem key={`${t.key}|${t.subtitle ?? ""}`} t={t} words={words} />)}
                      </div>
                      <More shown={site.terms.length} total={counts.terms} />
                    </>
                  ) : (
                    <p className="text-sm text-muted-foreground">{site.siteLoading ? "Searching..." : "No terms match."}</p>
                  )}
                </TabsContent>
              </Tabs>
            ) : (
              <Card>
                <CardContent className="py-12 text-center">
                  <SearchIcon className="h-12 w-12 text-muted-foreground mx-auto mb-4" />
                  <h3 className="text-lg font-medium text-foreground mb-2">
                    No results found
                  </h3>
                  <p className="text-muted-foreground mb-4">
                    Try adjusting your search terms or filters
                  </p>
                  {invited && <div className="mb-4"><Invited query={query} signedOut={signedOut} /></div>}
                  <Button 
                    variant="outline" 
                    onClick={() => {
                      setQuery("");
                      setSelectedTheme("all");
                      setSearchParams({});
                    }}
                  >
                    Clear search
                  </Button>
                </CardContent>
              </Card>
            )
          ) : (
            /* Welcome State */
            <div className="text-center py-12">
              <Card className="max-w-md mx-auto">
                <CardHeader>
                  <CardTitle className="flex items-center justify-center gap-2">
                    <SearchIcon className="h-6 w-6" />
                    Start Your Research
                  </CardTitle>
                </CardHeader>
                <CardContent>
                  <p className="text-muted-foreground mb-4">
                    Search across our extensive collection of articles, cultural terms, and research materials.
                  </p>
                  <div className="flex flex-wrap gap-2 justify-center">
                    {suggestions.slice(0, 8).map(term => (
                      <Button
                        key={term}
                        variant="outline"
                        size="sm"
                        onClick={() => updateSearchParams(term)}
                      >
                        {term}
                      </Button>
                    ))}
                  </div>
                </CardContent>
              </Card>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
