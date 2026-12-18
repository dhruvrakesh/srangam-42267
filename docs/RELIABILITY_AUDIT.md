# Srangam Platform Reliability Audit

**Last Updated**: 2026-02-15 (Enterprise Hardening Roadmap — Phase C)

---

## Executive Summary

This document captures the findings from a comprehensive reliability and scalability audit of the Srangam platform. It defines core invariants that must never break, identifies critical paths, and documents failure modes with mitigation strategies.

---

## Core Invariants (DO NOT BREAK)

### 1. Unique Slugs and Slug Aliases

Every article must have:
- A unique `slug` column value
- A unique `slug_alias` column value (if set)

**Enforcement:**
- Unique constraint on `slug` column
- Unique constraint on `slug_alias` column
- Import function checks for duplicates before insert

**Violation Impact:** Broken article URLs, 404 errors, SEO issues

### 2. Row-Level Security (RLS)

All tables with user data must have RLS enabled:
- Unauthenticated users: Read-only access to published articles
- Authenticated users: CRUD on own data
- Admins: Full access via `user_roles` table

**Critical Tables with RLS:**
- `srangam_articles` - Admin-only write, public read (published)
- `srangam_tags` - Admin-only write, public read
- `srangam_cultural_terms` - Authenticated write, public read
- `srangam_cross_references` - Authenticated write, public read
- `user_roles` - Admin-only access

**Violation Impact:** Data breach, unauthorized modifications

### 3. Usage Count Integrity

Usage counters must accurately reflect actual usage:
- `srangam_tags.usage_count` - Number of articles using tag
- `srangam_cultural_terms.usage_count` - Number of term occurrences

**Enforcement:**
- Database triggers on article updates
- `update_tag_stats` function with `SET search_path = 'public'`

**Violation Impact:** Incorrect analytics, broken AI context

### 4. Cross-Reference Integrity

Cross-references must maintain referential integrity:
- Source and target articles must exist
- No duplicate references
- Bidirectional references should be symmetric

**Enforcement:**
- Foreign key constraints on `source_article_id` and `target_article_id`
- Unique constraint on (source, target, type) tuple

**Violation Impact:** Broken "Related Articles" sections, orphaned references

### 5. Immutability of Historical Data

Version history must be preserved:
- `srangam_article_versions` - Previous article states (**⚠️ 0 rows as of Feb 2026 — this invariant is untested**)
- `srangam_markdown_sources` - Original markdown content (38 rows; 11 articles missing markdown)

**Violation Impact:** Lost audit trail, reproducibility failures

**Known Gap:** `srangam_article_versions` has never been populated. The append-only invariant exists in policy but has never been exercised in production. This should be verified when the versioning feature is activated.

### 6. Canonical URL Uniqueness (Phase F — February 2026)

Every article MUST have exactly one canonical URL at `/articles/:slug`. Root-level routes (e.g. `/monsoon-trade-clock`) MUST redirect to the canonical path using `<Navigate to="/articles/:slug" replace />`. No article content may be rendered at two different URLs.

**Enforcement:**
- All ~27 legacy root-level article routes in `App.tsx` are `Navigate` redirects
- `ArticlesRouter` handles all `/articles/*` routing
- `OceanicArticlePage` emits `<link rel="canonical" href="https://srangam.nartiang.org/articles/{slug}" />`
- Sitemap edge function only includes `/articles/:slug` paths for articles

**Violation Impact:** Google flags duplicate content, splits page authority, reduces indexing

### 7. Article Resolver Source Chain (Phase G — March 2026)

`resolveOceanicArticle(slug)` MUST check three sources in order:
1. `oceanic_cards_8.json` — 8 oceanic card articles (fast, local)
2. `MULTILINGUAL_ARTICLES` registry — 28 full multilingual articles (fast, local)
3. Database `srangam_articles` with `status=published` (async, network)

**Enforcement:**
- `src/lib/articleResolver.ts` contains the ordered lookup chain
- `MULTILINGUAL_ARTICLES` fallback prevents Phase F redirect regressions
- Database query uses `.or()` to match both `slug` and `slug_alias`

**Violation Impact:** Articles return "not found" despite having full content in the codebase

### 8. Slug Deduplication in Article Listings (Phase G — March 2026)

`mergeArticleSources()` MUST deduplicate articles when the same content exists in both JSON and database sources. Database version is preferred. Slug keys are normalized by stripping `/articles/` prefix.

**Enforcement:**
- `src/lib/unifiedArticleUtils.ts` uses `Set`-based deduplication
- DB articles are added first (preferred), JSON articles only if not already seen

**Violation Impact:** Duplicate article cards on listing/browse pages

## Critical Paths

### 1. Markdown Import Pipeline

**Path:** Admin Dashboard → `markdown-to-article-import` → Database

**Components:**
- YAML frontmatter parsing
- Slug generation and normalization
- Cultural term extraction
- Cross-reference calculation
- Tag generation (AI)

**Failure Modes:**
- Invalid YAML syntax → Returns `SRANGAM-E002`
- Duplicate slug → Returns `SRANGAM-E001`
- AI rate limit → Returns 429 with fallback
- Database timeout → 10s timeout with error state

**Monitoring:**
- Edge function logs with timing
- Import success/failure counts in dashboard

### 2. Article Resolution

**Path:** URL slug → `resolveOceanicArticle()` → Article data

**Components:**
- `src/lib/articleResolver.ts` - Main resolver
- `src/lib/slugResolver.ts` - Centralized slug lookup
- Supabase query with OR condition

**Failure Modes:**
- Query timeout (10s) → Shows error with retry button
- Article not found → Shows 404 page
- Network error → Shows error state

**Monitoring:**
- Query timing logs: `[articleResolver] Query completed in Xms`
- Resolution logs: `[slugResolver] Resolved: slug → id`

### 3. Tag Generation

**Path:** Article content → `generate-article-tags` → Normalized tags

**Components:**
- OpenAI/Lovable AI GPT-4o-mini integration
- Fuzzy matching against existing taxonomy
- Tag normalization and deduplication

**Failure Modes:**
- AI rate limit → 429 response
- No API key → 500 with configuration error
- Empty content → Returns default tags

### 4. Cross-Reference Calculation

**Path:** Article import → Tag/theme comparison → `srangam_cross_references`

**Current Algorithm (O(N)):**
1. Load all published articles
2. For each article: compare tags (≥2 shared), check theme
3. Insert bidirectional references

**Performance Note:** With 49 articles (Feb 2026), takes ~500ms. Threshold for optimization is >1s. Well within capacity.

**Future Optimization (Phase 19b):**
- Add `tag_vector` column with GIN index
- Use text search for similarity matching
- Reduce to O(log N) complexity

### 5. Audio Narration

**Path:** Article → TTS Edge Function → Google Drive cache → Audio playback

**Components:**
- ElevenLabs (primary English)
- OpenAI TTS (fallback English)
- Google Cloud TTS (Indic languages)
- `tts-save-drive` for caching

**Failure Modes:**
- Provider 401/403 → Auto-fallback to next provider
- Rate limit → 429 with retry guidance
- Memory limit → Chunked processing (8 chunks max)

---

## Performance Benchmarks

### Target SLAs

| Metric | Target | Current | Status |
|--------|--------|---------|--------|
| Article page load | < 2s | ~1.5s | ✅ |
| Slug resolution | < 100ms | ~50ms | ✅ |
| Cross-ref calculation | < 500ms | ~300ms | ✅ |
| Tag generation | < 5s | ~3s | ✅ |
| Cultural term import | < 500ms | ~2s | ⚠️ (N+1) |

### Thresholds for Action

| Metric | Warning | Critical |
|--------|---------|----------|
| Article count | 100 | 500 |
| Cross-references | 2,000 | 10,000 |
| Cultural terms | 5,000 | 20,000 |
| Tags | 500 | 2,000 |

---

## Known Issues and Mitigations

### 1. Cultural Terms N+1 Pattern

**Issue:** Each term extraction triggers individual SELECT + INSERT
**Impact:** Slow imports with many terms
**Mitigation (Phase 19c):** Batch upsert with single query

### 2. Cross-Reference O(N) Scaling

**Issue:** Full article scan on every import
**Impact:** Import time grows linearly with article count
**Mitigation (Phase 19b):** `tag_vector` column with GIN index

### 3. Tag Categorization One-Shot

**Issue:** AI has no memory of previous categorizations
**Impact:** 29% of tags remain uncategorized
**Mitigation (Phase 19a):** Include historical examples in prompt

### 4. Client-Side Data Processing

**Issue:** `useAllArticles` fetches entire table
**Impact:** Slow initial load at scale
**Mitigation (Phase 19d):** Server-side pagination

---

## Rollback Procedures

### Edge Function Rollback

1. Navigate to Lovable Cloud → Functions
2. Select the affected function
3. View deployment history
4. Redeploy previous version

### Database Rollback

Schema changes are additive - no destructive migrations.

To remove Phase 19b columns:
```sql
DROP INDEX IF EXISTS idx_articles_tag_vector;
ALTER TABLE srangam_articles DROP COLUMN IF EXISTS tag_vector;
ALTER TABLE srangam_articles DROP COLUMN IF EXISTS tags_hash;
```

---

## Security Considerations

### Verified RLS Policies

| Table | SELECT | INSERT | UPDATE | DELETE |
|-------|--------|--------|--------|--------|
| srangam_articles | Public (published) | Admin | Admin | Admin |
| srangam_tags | Public | Admin | Admin | Admin |
| srangam_cultural_terms | Public | Auth | Auth | Auth |
| srangam_cross_references | Public | Auth | Auth | Auth |
| srangam_article_metadata | Public (published) | Auth | Auth | Auth |
| srangam_context_snapshots | Admin | Admin | — | — |
| user_roles | Own/Admin | Admin | Admin | Admin |

**✅ Phase B complete (February 2026)**: Overly permissive write policies tightened to `has_role(auth.uid(), 'admin')` on 10 tables: `srangam_articles` (redundant ALL dropped), `srangam_article_analytics`, `srangam_article_evidence`, `srangam_article_metadata`, `srangam_article_versions`, `srangam_correlation_matrix`, `srangam_cultural_terms`, `srangam_inscriptions`, `srangam_purana_references`, `srangam_translation_queue`. Edge functions using service role key are unaffected.

**Deferred** (not flagged by linter, `auth.role() = 'authenticated'` — stricter than `true`):
- `srangam_cross_references`, `srangam_markdown_sources`, `srangam_article_chapters`, `srangam_book_chapters`, `srangam_article_bibliography`, `srangam_bibliography_entries`

### False Positive Security Warnings (Permanently Acknowledged)

The following warnings are acknowledged and safe:
- `spatial_ref_sys` RLS disabled — PostGIS system catalog table, not user data
- `st_estimatedextent` mutable search path (×3) — PostGIS C-language system functions, cannot be altered
- `geography_columns` / `geometry_columns` no RLS — PostGIS system views
- `user_roles` public exposure — Has proper RLS (3 policies verified)
- Extensions in public schema (PostGIS) — Required by geospatial features
- Leaked password protection disabled — Platform-level setting, not configurable via migration

---

## Phase C: Logic Hardening (February 2026) ✅

### Structured Error Schema

All 8 key edge functions now return standardized error responses via `_shared/error-response.ts`:

```json
{
  "success": false,
  "error": {
    "code": "E_VALIDATION | E_DUPLICATE | E_TIMEOUT | E_RATE_LIMIT | E_CONFIG | E_INTERNAL",
    "type": "validation | conflict | timeout | external_service | config | internal",
    "message": "Human-readable error message",
    "hint": "Actionable guidance for the admin"
  }
}
```

**Functions updated**: `markdown-to-article-import`, `generate-article-tags`, `enrich-cultural-term`, `backfill-bibliography`, `detect-duplicate-articles`, `generate-article-seo`, `batch-import-from-github`, `analyze-tag-relationships`.

**Backward compatibility**: Functions that return extra fields in errors (e.g., `tags: []`, `is_duplicate: false`, `metaDescription`) continue returning those fields alongside the new structured `error` object.

### Front-matter Validation

The import pipeline now validates before any database writes:
- **Language code**: Must be one of `en`, `hi`, `pa`, `ta`, `te`, `ml`, `kn`, `bn`, `gu`, `mr`, `sa`
- **Title**: Required, max 500 characters
- Invalid input returns `E_VALIDATION` with actionable hint

### Slug Concurrency Guard

- **Overwrite mode**: Uses atomic `.upsert({ onConflict: 'slug' })` — eliminates race window
- **Non-overwrite mode**: Catches Postgres `23505` specifically and returns `E_DUPLICATE` with HTTP 409 — no raw database errors leak to frontend

### Frontend Error Handler

`MarkdownImport.tsx` reads structured `error.code` first, falling back to legacy string-matching for backward compatibility.

---

## Phase D: Unified Search (February 2026) ✅

### Problem Fixed

Search page (`/search`) and navigation bar search dropdown only queried hardcoded JSON data (`MULTILINGUAL_ARTICLES` / `ARTICLES`), missing 41 published database articles (e.g., "Patiala", "Hinglaj"). The Articles browse page already worked correctly using `useAllArticles` + `mergeArticleSources`.

### Solution

Both search surfaces now merge JSON articles with database articles via `useAllArticles` hook:

- **`src/pages/Search.tsx`**: After existing `searchArticles()` call for JSON results, DB articles are filtered client-side with relevance scoring (title: 80, slug: 60, tags: 30, excerpt: 20, theme: 10). Results are deduplicated by ID and merged.
- **`src/components/navigation/SearchResults.tsx`**: Merges `ARTICLES` (JSON) with `useAllArticles()` (DB) before filtering. Increased result limit from 5 to 8.

### Deduplication

A `Set` of JSON result IDs is built first; DB articles with matching IDs are skipped. This prevents duplicate entries when an article exists in both sources.

### Performance

- `useAllArticles` has 5-minute `staleTime` via TanStack Query -- no redundant DB hits
- Client-side filtering of 41 articles is negligible overhead
- No new API calls, edge functions, or schema changes

### Future (Phase E2)

Semantic/vector search using existing `srangam_search_articles_semantic` RPC and embeddings column.

---

## Phase E1: Server-Side Full-Text Search (February 2026) ✅

### Problem Fixed

Phase D's unified search downloaded ALL articles (including full `content` JSONB) to the client for filtering. Navigation bar had no live search dropdown — users had to submit and wait for page load.

### Solution

Server-side full-text search using Postgres `tsvector` + GIN index via `srangam_search_articles_fulltext` RPC function:

- **`search_vector` column**: Trigger-maintained tsvector combining title (A), tags (A), dek (B), theme (B), slug (B), author (C)
- **GIN index**: `idx_srangam_articles_search_vector` for sub-millisecond lookups
- **RPC function**: `srangam_search_articles_fulltext(search_query, result_limit)` using `websearch_to_tsquery` with ILIKE fallback on title/slug
- **`SECURITY DEFINER`** with `SET search_path = 'public'` and internal `status = 'published'` filter
- Returns only metadata fields (no `content` JSONB) — major bandwidth reduction

### Architecture

```
Search page / Nav dropdown
  → useSearchArticles hook
    → srangam_search_articles_fulltext RPC (server-side, GIN-indexed)
    → searchArticles() JSON (client-side, legacy)
    → Deduplicate + merge + sort by rank
```

### Performance

| Metric | Before (Phase D) | After (Phase E1) |
|--------|------------------|-------------------|
| Data transferred per search | ~200KB+ (all articles) | ~2-10KB (matching rows only) |
| Query time at 500 articles | ~50ms+ client-side | ~2ms server-side (GIN) |
| Nav bar feedback | None (page navigation) | Live dropdown as you type |

### Nav Bar Live Dropdown

`HeaderNav.tsx` now renders `SearchResults` as a positioned dropdown when input has ≥2 characters. Closes on submit (navigates to `/search`), on blur (200ms delay for click), or when a result is clicked.

### Rollback

```sql
DROP INDEX IF EXISTS idx_srangam_articles_search_vector;
DROP TRIGGER IF EXISTS trg_srangam_articles_search_vector ON srangam_articles;
DROP FUNCTION IF EXISTS srangam_update_search_vector();
DROP FUNCTION IF EXISTS srangam_search_articles_fulltext(text, integer);
ALTER TABLE srangam_articles DROP COLUMN IF EXISTS search_vector;
```

---

## Monitoring Checklist

- [ ] Edge function error rate < 1%
- [ ] Query timeout errors = 0
- [ ] Import success rate > 95%
- [ ] Tag categorization rate > 90%
- [ ] Cross-reference orphan count = 0
- [ ] Usage count accuracy = 100%
- [ ] Search covers both JSON and DB articles

---

## Phase H Invariant — Markdown Import Pipeline

**Invariant:** PUA characters (U+E000–U+F8FF), `citeturn…` placeholder
tokens, and unfenced mermaid blocks **MUST NOT** reach `marked.parse`.
The importer enforces this by composing a pure-function pipeline
(`supabase/functions/_shared/markdown-pipeline.ts`):

```
sanitizeEscapes  →  stripExportArtifacts  →  normalizeDiagrams  →  marked.parse
```

Modelled on Pandoc / Quarto Lua filter chains. Each step is independently
testable, idempotent, and side-effect free. Future importers (DOCX bridge,
GitHub batch import) MUST reuse `runImportPipeline` rather than
re-implement sanitisation.

**Frontend invariant:** fenced ```mermaid blocks are rendered exclusively
through `<MermaidBlock>` (`src/components/articles/enhanced/MermaidBlock.tsx`),
which lazy-imports `mermaid`, runs with `securityLevel: 'strict'`, reserves
height to eliminate CLS, and re-renders on light/dark theme changes.

---

## Phase H.1 Invariants — Defence-in-Depth, Observability, Performance

### Sanitiser invariants (defence-in-depth)

PUA / `citeturn…` artefacts MUST be stripped at **two** independent layers:

1. **Ingest layer** — `runImportPipeline` (shared edge module) is invoked
   by every importer (`markdown-to-article-import`,
   `batch-import-from-github`). New importers MUST call it; never
   re-implement sanitisation.
2. **Render layer** — `sanitizeSnippet` / `stripExportArtifacts` are
   called wherever article text crosses a presentation surface:
   - `src/components/oceanic/OceanicArticlePage.tsx` (`<Helmet>` title /
     description / OG tags)
   - `src/hooks/useSearchArticles.ts` (search snippets + highlighted hits)
   - `supabase/functions/generate-article-og` (image-prompt construction)
   - `supabase/functions/generate-article-seo` (meta description fallback)

Either layer is sufficient on its own; both are required so a regression
in one cannot reach end users. Frontend (`src/lib/textSanitizer.ts`) and
edge (`supabase/functions/_shared/text-sanitizer.ts`) implementations are
**string-identical regex pairs**, kept in sync by Deno test
`text-sanitizer: edge re-export matches pipeline impl`.

### Observability log shape (OpenTelemetry-aligned)

Every importer stage emits **exactly one** structured JSON line via
`stage()` from `supabase/functions/_shared/observability.ts`:

```json
{ "evt": "import_stage", "stage": "<name>", "ms": 12, "ts": "<ISO>", "...": "..." }
```

Each import run terminates with a single `import_complete` summary line
carrying total duration and per-stage timings. Free-form `console.log`
for per-import events is forbidden — query stability depends on the
shape above. Stage names are stable identifiers
(`pipeline_clean`, `frontmatter`, `marked_parse`, `metadata_extract`,
`db_upsert`); renaming is a breaking change for log queries.

### Performance invariants

- **`mermaid` (~600 KB)** MUST remain a **dynamic import** inside
  `MermaidBlock`. Articles without diagrams MUST NOT pay its bundle cost.
  Verify with `bun run build` — `mermaid` should appear in its own chunk,
  never in the main entry.
- **Mermaid render timing** is exposed via `performance.measure('mermaid:<id>')`
  so DevTools / Lighthouse / RUM tools see it natively. In dev
  (`import.meta.env.DEV`) a `[mermaid]` console line reports
  `{ importMs, renderMs, totalMs }`.
- The shared pipeline (`runImportPipeline`) is O(n) on text length and
  runs once per import. Adding new regex stages MUST preserve linearity
  and idempotency (`pipeline(pipeline(x)) === pipeline(x)`), enforced by
  Deno test `runImportPipeline: idempotent`.

### Test coverage contract

`supabase/functions/markdown-to-article-import/pipeline_test.ts` (18
tests) is the canonical regression suite for the import pipeline. It
runs without network or DB access via `supabase--test_edge_functions`.
Any change to `markdown-pipeline.ts` or either `text-sanitizer.ts` MUST
keep this suite green.

---

## Phase H.2 — Geographical Context (Gazetteer + Pins)

### Invariants (DO NOT BREAK)

1. **Gazetteer is canonical.** All article ↔ place links MUST go through
   `srangam_gazetteer` (one row per real-world place, with diacritic-correct
   `canonical_name`, `name_variants[]`, lat/lon, `precision`).
   Free-text place strings on `srangam_article_evidence` remain for
   provenance but MUST NOT be rendered on maps.
2. **Pin storage is idempotent.** `srangam_article_pins` uses the composite
   PK `(article_id, gazetteer_id)`. The backfill function MUST upsert with
   `onConflict: 'article_id,gazetteer_id'` so re-running is safe.
3. **Confidence is a closed enum.** `'A' | 'B' | 'C'` only.
   - `A` — direct evidence row (`srangam_article_evidence.place` matched).
   - `B` — deterministic gazetteer regex matched in article content.
   - `C` — AI NER (`_shared/ai-provider.ts`) suggested + matched.
   Adding a new tier requires a migration and a docs update here first.
4. **Tenant-aware AI only.** `_shared/ai-provider.ts` MUST call the user's
   `GEMINI_API_KEY` (primary, `gemini-2.5-flash`) and `OPENAI_API_KEY`
   (fallback, `gpt-4o-mini`) directly. The Lovable AI Gateway MUST NOT be
   used for pin extraction — billing and observability already live on the
   user's own provider accounts.
5. **Backfill is admin-only.** `backfill-article-pins` validates the caller's
   JWT and checks `user_roles.role = 'admin'` server-side. Never expose to
   anonymous traffic.
6. **Map is lazy.** Leaflet (~150 kB gz) MUST stay behind a `React.lazy`
   boundary (`ArticleMiniMap`) and the user MUST opt in via the
   "View Interactive Map" toggle. Articles without pins MUST NOT mount the
   component or render the card at all.

### Performance budgets

- Article-page critical path bundle MUST NOT include `leaflet` or
  `leaflet/dist/leaflet.css`. Verify with `bun run build` — both belong
  to a separate chunk.
- Pin loader (`src/lib/articlePins.ts`) does **one** Supabase round-trip
  per article (join `srangam_article_pins` → `srangam_gazetteer`),
  hard-bounded at 4 s. On timeout it returns `[]` so the article still
  renders.
- `ArticleMiniMap` emits `performance.measure('article-map:<slug>', …)`,
  parallel to Phase H.1's `mermaid:<id>` measure, so DevTools / RUM see
  map render cost natively.

### Observability log shape (extends Phase H.1)

`backfill-article-pins` emits the same `stage()` lines as the importer,
plus a per-article summary:

```json
{ "evt": "pin_stage", "stage": "pin_evidence|pin_scan|pin_ai|pin_upsert",
  "article_id": "...", "ms": 12, "ok": true, "ts": "<ISO>" }

{ "evt": "pin_complete", "article_id": "...", "slug": "...",
  "inserted": 7, "pins_a": 2, "pins_b": 4, "pins_c": 1,
  "total_ms": 1820, "ts": "<ISO>",
  "ai": { "provider": "gemini", "model": "gemini-2.5-flash",
          "prompt_tokens": 512, "completion_tokens": 128,
          "latency_ms": 940, "cost_usd_estimate": 0.000077 } }
```

Renaming `evt`, `stage`, or top-level field names is a breaking change
for cost dashboards and log queries.

---

## 2026-05-17 baseline — Phase K.3 (Mobile-viewport invariant MV-01)

**MV-01 — Mobile-viewport invariant.** No article-body component may
emit a `min-w-[≥640px]` element that is not wrapped in an
`overflow-x-auto` container (or a Radix `ScrollArea` with a horizontal
scrollbar). Violations cause the document body to grow to the inner
min-width on mobile, forcing the browser to zoom out and surface the
desktop layout — which the user perceives as "site opened in desktop
mode on phone."

### Audited offenders (2026-05-17)

| File                                                         | Element        | Status        |
| ------------------------------------------------------------ | -------------- | ------------- |
| `src/components/geology/DeepTimeTimeline.tsx`                | `min-w-[1200px]` | Wrapped in `overflow-x-auto` (Phase K.3) |
| `src/components/oceanic/CorrelationTable.tsx`                | `min-w-[300px]` etc. | Already wrapped at line 111 |
| `src/components/i18n/GatedLanguageSwitcher.tsx`              | `min-w-[200px]`  | `max-w-full` added (Phase K.3) |
| `src/components/i18n/EnhancedLanguageSwitcher.tsx`           | `min-w-[120px]`  | Safe (<640 px), no change |
| `src/components/narration/NarrationControls.tsx`             | `min-w-[120px]`  | Safe inside flex, no change |

### Regression check

When adding a new article-body component with a fixed `min-w-[…]`
element, grep for `min-w-\[` in `src/components/` and re-confirm each
hit either (a) sits inside `overflow-x-auto` / `ScrollArea`, or (b)
uses a value `< 640px` and lives in a flex container with `max-w-full`.

---

## 2026-05-17 update — MV-01 Verification (Phase L.3)

Two complementary nets enforce MV-01:

1. **Automated (source scan).** `src/__tests__/responsive/article-overflow-360.test.ts`
   walks `src/**/*.{ts,tsx}` and fails CI if any file declares a Tailwind
   `min-w-[Npx]` (N ≥ 360) without an `overflow-x-auto`/`overflow-auto`
   sibling in the same source file. Catches the exact regression class
   that broke mobile in Phase K (fixed-width child rendered into article
   body without a horizontal scroll container).

2. **Manual cross-browser sweep (pre-release).** On the Bhṛgu/Aṅgiras
   article (`/articles/rishi-genealogies-vedic-tradition`) at 360×640:

   - [ ] iOS Safari 17 — no horizontal page scroll; `DeepTimeTimeline`
     scrolls internally only.
   - [ ] Android Chrome 124 — same.
   - [ ] Samsung Internet 24 — same.
   - [ ] Language switcher trigger fits within viewport.

`ArticlePage.tsx` exposes a stable `[data-testid="article-body"]` anchor
for future Playwright instrumentation.

---

## 2026-05-17 — Phase M Security Hardening

Enterprise resolution of all six Security panel findings. Aligned with `mem://security/rls-write-policy-standardization` and `mem://security/database-function-hardening`.

### M.1 — jspdf upgraded
- `^3.0.2` → `^3.0.4`. Only consumer is `src/lib/pdfGenerator.ts`, which uses `new jsPDF`, `text`, `addImage`, `save` — none of the vulnerable surfaces (`AcroForm`, `addJS`, `FreeText`, BMP/GIF, XMP).
- If supply-chain scanner re-flags v3, upgrade to `^4.2.1` (API unchanged for our surface).

### M.2 — user_roles role-enumeration surface closed
- Migration dropped `"Users can view their own roles"` SELECT policy on `public.user_roles`.
- `src/contexts/AuthContext.tsx#checkAdminRole` now calls `supabase.rpc('has_role', { _user_id, _role: 'admin' })`. Returns only a boolean. SECURITY DEFINER with `SET search_path = public`.
- `"Admins can view all roles"` policy preserved (Admin Dashboard listing of all roles).
- Only client reader of `user_roles` was `AuthContext.tsx`; switching to RPC removes the only direct-read code path.

### M.3 — HIBP leaked-password protection enabled
- `password_hibp_enabled: true`. Other auth posture preserved: signups open, no anonymous, email verification still required.
- Verify: signup with `password123` → API rejection.

### M.4 — Accepted Risks

| Item | Reason |
| ---- | ------ |
| `public.spatial_ref_sys` RLS disabled | PostGIS extension-owned reference table; only standard EPSG entries; app never writes. RLS on extension tables is contraindicated by Supabase and breaks PostGIS internals. |

Recorded in security memory; do not re-flag.

### Verification matrix

- [x] Migration applied — `DROP POLICY ... user_roles` succeeded.
- [x] HIBP enabled via `configure_auth`.
- [x] `jspdf` 3.0.4 installed, dev server restarted clean.
- [x] `AuthContext.checkAdminRole` routed through `has_role` RPC.
- [ ] Manual: admin sign-in → admin sidebar visible.
- [ ] Manual: non-admin sign-in → no admin nav, no console errors.
- [ ] Manual: PDF export from Reading Room renders.
- [ ] Manual: signup with weak password rejected.

---

## Phase N — Hardening Pass (Post-Phase-M Re-scan, 2026-05-17)

Re-scan after Phase M surfaced 5 errors + 8 warnings + 1 info that were always present but masked by prior policy ordering. Phase N resolves every finding in 5 reversible commits. See `.lovable/plan.md` for the full plan.

### N.1 — Draft articles hidden from anon
- Dropped `"Anyone can view articles"` (`USING(true)`) on `srangam_articles`.
- Added `"Admins can view all articles"` (admin-only via `has_role`).
- Public anonymous reads now flow exclusively through `"Public read published articles"` (`status='published'`).

### N.2 — Admin-jobs Realtime locked to admins
- Kept `srangam_admin_jobs` in `supabase_realtime` publication so `useAdminJob` keeps live UI.
- Added restrictive `realtime.messages` SELECT policy requiring `has_role(auth.uid(),'admin')`.

### N.3 — Server-side auth gate on edge functions
- New `_shared/auth-gate.ts` exports `requireUser()` and `requireAdmin()`.
- `requireUser` applied to `tts-stream-openai|elevenlabs|google` (cost back-stop for admin-only narration).
- `requireAdmin` applied to all write/cost/generation functions (19 total). Public exceptions documented: `generate-sitemap`, `gdrive-image-proxy`, `get-public-config`, `imaging-handoff-token`.

### N.4 — `jspdf` ≥ 4.2.1
- All v3 CVEs cleared. Stable API surface (`new jsPDF`, `text`, `addImage`, `save`) used in `pdfGenerator.ts`.

### N.5 — `ProtectedRoute` admin gate
- `if (!user || !isAdmin) → /auth`. Backed by Phase M `has_role` RPC.

### N.6 — RLS tightening
- `narration_analytics`: SELECT restricted to owner or admin (anon row read closed).
- `srangam_audio_narrations`: writes restricted to admin or service-role.
- Editorial content tables (book chapters, article chapters, bibliography entries, article bibliography, markdown sources, cross references): blanket `authenticated` write replaced with admin-only.

### N.7 — `SECURITY DEFINER` EXECUTE lockdown
- Revoked from `public/anon/authenticated`: `update_tag_stats`, `srangam_update_updated_at`, `srangam_increment_bibliography_usage`, `srangam_increment_term_usage`, `increment_term_usage_counts`, `analyze_tag_cooccurrence`, `get_purana_statistics`.
- Kept: `has_role`, `srangam_search_articles_fulltext`, `srangam_search_articles_semantic`.

### N.8 — Storage bucket listing closed
- Dropped public `SELECT` policies on `storage.objects` for `srangam-articles` and `og-images`.
- Replaced with admin-only `SELECT` policies. Direct CDN URLs still serve public files.

## Accepted Risks (updated)

- PostGIS `spatial_ref_sys` — extension-owned reference table, no PII, no application writes. RLS not enabled by design.

## Invariants Added (Phase N)

11. Every cost-bearing edge function requires a valid Supabase JWT (and admin role where applicable).
12. `srangam_articles` SELECT for anon = `status='published'` only.
13. `realtime.messages` requires `has_role(auth.uid(),'admin')` for SELECT.
14. Public buckets serve files via CDN URLs; object listing is admin-only.
15. `SECURITY DEFINER` functions are EXECUTE-restricted by default; only explicitly listed RPCs are callable by `anon`/`authenticated`.

---

## Phase O — Residual Security Triage (2026-05-17)

Re-scan after Phase N flagged 14 items; live `pg_policies` / `pg_proc` inspection found 6 stale, 3 informational/accepted, and 5 real. Real ones fixed in one migration + one follow-up migration + ~6 LOC FE.

### O.1 — `srangam_book_chapters` RLS `OR true` bug
- Dropped policy with `((status='published') OR true)`; replaced with `status='published'` for `public` and a separate admin-all-rows SELECT.

### O.2 — `srangam_audio_narrations` cost/metadata leak
- Created `public.srangam_audio_narrations_public` view (`security_invoker=on`) exposing only playback-safe columns plus `content_hash`/`character_count` needed for the in-app cache lookup. `cost_usd`, `provider_metadata`, `google_drive_file_id` excluded.
- Base table SELECT restricted to `has_role(auth.uid(),'admin') OR auth.role()='service_role'`.
- `NarrationService.getCachedAudio` now reads from the view.

### O.3 — `srangam-articles` bucket write hardening
- Replaced authenticated-wide INSERT/UPDATE/DELETE policies on `storage.objects` with admin-only equivalents (`has_role(auth.uid(),'admin')`). Public CDN reads unchanged.

### O.4 — SECURITY DEFINER EXECUTE lockdown (residual)
- Revoked EXECUTE on `analyze_tag_cooccurrence` and `get_purana_statistics` from `PUBLIC/anon/authenticated`. Service-role tooling unaffected.

### O.5 — Markdown XSS hardening
- Added `rehype-sanitize@6.0.0`. `ProfessionalTextFormatter` now applies `[rehypeRaw, [rehypeSanitize, articleSanitizeSchema]]` at every render site. Schema permits footnote anchors, `data-*` cultural-term markers, `colSpan/rowSpan`, `dir/lang`, `className`; strips `<script>`, event handlers, `javascript:` URLs.

## Accepted Risks (updated 2026-05-17)

- PostGIS `spatial_ref_sys` — extension-owned, no RLS by design.
- PostGIS `st_estimatedextent` SECURITY DEFINER — extension-owned, no app-data impact.
- PostGIS extensions installed in `public` schema — Supabase project default.
- Function-search-path warnings on built-in PostGIS functions — not user-defined; not actionable.

## Invariants Added (Phase O)

16. Public consumers of audio narration metadata MUST read `srangam_audio_narrations_public`; base table reads require admin or service role.
17. Article HTML rendering MUST flow through `rehype-sanitize` with the project's allow-list schema.
18. Book chapters with `status != 'published'` are visible only to admins.

---

## 2026-05-28 — Phase P (Mobile prose overflow invariant MV-02)

**Context.** Field report (`srangam.nartiang.org` at 384 px CSS, DPR 2.81): the Satīsar article was clipped at the right edge — H1, dek, body paragraphs, and the `Jalodbhava` cultural-term chip all extended past the viewport. The `<article>` itself was wider than `window.innerWidth`. MV-01 was intact (the `min-w-[900px]` table at `ProfessionalTextFormatter.tsx:407` still sits inside `overflow-x-auto`) — this is a **different** overflow class that MV-01 does not cover.

### Root cause

Three compounding presentation defects:

1. **Article container had no overflow guard** — `ArticlePage.tsx:70` declared `max-w-4xl mx-auto px-4 py-8 relative` with no `min-w-0` (so a `min-content` child could inflate it) and no `overflow-x-clip` (so an escaping descendant pushed the page scroll).
2. **Double horizontal gutter** — `ArticlePage.tsx:70` applied `px-4`, then `ArticlePage.tsx:145` wrapped content in `<div class="max-w-4xl mx-auto px-6">`. 16 + 24 = 40 px of side padding on a 384 px viewport left only 344 px for `prose-xl` (20 px body).
3. **Cultural-term chip rendered `inline-block`** — `CulturalTermTooltip.tsx:59` (`relative inline-block …`) prevented the row "chip + space + 22-char token" from breaking; `overflow-wrap: break-word` only breaks tokens that *alone* exceed the line, not chip-adjacent rows.

### MV-02 — Mobile prose overflow invariant

No article-body component may emit text whose natural inline row exceeds the viewport width. Specifically:

- `<article data-testid="article-body">` MUST declare `overflow-x-clip` (with bracketed `[overflow-x:clip]` fallback for older Android WebView) and `min-w-0 w-full`.
- `.article-content` paragraphs, list items, and `h1`–`h3` MUST use `overflow-wrap: anywhere` at `@media (max-width: 640px)` (scoped to avoid desktop rhythm shifts).
- Cultural-term chips, inline anchors, and `<code>` inside `.article-content` MUST be `inline` (never `inline-block`) at mobile widths and MUST cap at `max-width: 100%`.
- Article body typography ramps from `prose-lg` (< 640 px, 18 px) to `prose-xl` (≥ 640 px, 20 px).
- Article H1 ramps `text-3xl → sm:text-4xl → md:text-5xl → lg:text-6xl` (smooth ramp; no `text-4xl → text-6xl` jump).

### Code changes (Phase P, 2026-05-28)

| File | Change |
|------|--------|
| `src/components/articles/ArticlePage.tsx` L70 | Added `overflow-x-clip [overflow-x:clip] w-full min-w-0`; gutter consolidated to `px-4 sm:px-6 lg:px-8` |
| `src/components/articles/ArticlePage.tsx` L92 | Icon halo `p-5 sm:p-8`; icon size `48` mobile / `64` desktop via `useIsMobile()` |
| `src/components/articles/ArticlePage.tsx` L97 | H1 ramp + `break-words [overflow-wrap:anywhere] [hyphens:auto]` |
| `src/components/articles/ArticlePage.tsx` L103 | Dek `break-words [overflow-wrap:anywhere]` |
| `src/components/articles/ArticlePage.tsx` L145 | Inner wrapper changed to `px-0 min-w-0` (removes double gutter) |
| `src/components/articles/enhanced/ProfessionalTextFormatter.tsx` L591 | `prose prose-lg sm:prose-xl max-w-none article-content` |
| `src/components/language/CulturalTermTooltip.tsx` L59 | `inline-block` → `inline break-words [overflow-wrap:anywhere]` |
| `src/index.css` (new `@media (max-width: 640px)` block) | `overflow-wrap: anywhere` on `.article-content` text + chip cap |

### Regression net (MV-02)

`src/__tests__/responsive/article-prose-overflow.test.ts` (new):

1. `ArticlePage.tsx`: the `data-testid="article-body"` element must include both `overflow-x-clip` and `min-w-0`.
2. `index.css`: must contain a `@media (max-width: 640px)` block declaring `overflow-wrap: anywhere` for `.article-content`.
3. `CulturalTermTooltip.tsx`: trigger className must NOT contain `inline-block`.
4. Source-walk under `src/components/articles/**`: any className combining `inline-block` + `px-` must also include `max-w-full` (allowlist: `MagadhaReligiousTimeline` event badge, `ArticleMiniMap` legend dot — both non-text-flow decorative).

MV-01 is now scoped as "table/wide-child overflow only" and complemented by MV-02.

### Manual cross-browser sweep (pre-release)

On `/articles/satisar-springs-and-shifting-shores`, `/articles/reassessing-ashoka-legacy`, `/articles/rishi-genealogies-vedic-tradition` at 320 / 360 / 390 / 414 px:

- [ ] iOS Safari 17 — `document.documentElement.scrollWidth === window.innerWidth`.
- [ ] Android Chrome 124 — same; cultural-term chip wraps with text, tooltip tap still works.
- [ ] Samsung Internet 24 — same.

### Accepted desktop delta

Removing the inner `px-6` and switching outer to `px-4 sm:px-6 lg:px-8` produces a net −8 px desktop gutter (40 → 32 px). Within visual tolerance; no regression for Cross-References / data components, which remain `mx-auto max-w-4xl`.



## 2026-05-28 — Phase Q / R / S (Mobile chrome MC-01, Tap-target TA-01, Scroll-restore SR-01)

**Context (temporal note).** After Phase P closed prose overflow (MV-02), field testing on `srangam.nartiang.org` at 390 × 844 still surfaced three reading-experience regressions that MV-01 / MV-02 do not cover:

1. **Mobile chrome pressure (MC-01).** The full `EnhancedLanguageSwitcher` (`min-w-[200px]` on mobile) plus the fixed bottom tab bar created horizontal pressure at 320–360 px and covered article footers on devices with iOS home indicators. The dev-only `NarrationDebugPanel` (`minWidth: 220`, `bottom: 12`) sat directly on top of the bottom tabs during QA, masking real bottom-chrome regressions.
2. **Tooltip touch reliability (TA-01).** `CulturalTermTooltip` used Radix `Tooltip` with a non-focusable inline `<span>` trigger. On touch devices Radix Tooltip does not open on tap, and the hit target was ~28 × (term-width + 8 px) — below WCAG 2.5.5 AAA (24 × 24) and Apple HIG (44 × 44).
3. **Scroll restoration (SR-01).** `ScrollToTop` always called `window.scrollTo(0)` on every `pathname` change, including POP navigations, destroying browser back/forward scroll restoration. The reading-progress bar (driven by `useReadingProgress` scroll listener) further flashed `0%` until the user nudged.

### Invariants

**MC-01 — Mobile chrome must not cause horizontal page scroll.** On all article routes at 320 / 360 / 390 / 414 px, `document.documentElement.scrollWidth <= clientWidth`. Header chrome uses the compact language switcher (`variant="compact"`) below `sm`. Fixed bottom chrome includes `pb-[env(safe-area-inset-bottom)]`. Dev overlays cap at `maxWidth: calc(100vw - 24px)` and sit above the mobile bottom tab bar so they cannot mask production chrome regressions during QA.

**TA-01 — Cultural-term and similar inline triggers.** Must remain inline (MV-02 cross-check). Must be focusable (`role="button"` + `tabIndex={0}`), keyboard-operable (Enter/Space toggle, Escape close), `aria-expanded` reflects state. Coarse-pointer hit area is expanded to ≥ 44 × 44 px via an absolutely positioned `::before` pseudo (`inset-y-[-14px] inset-x-[-10px]` under `@media(pointer:coarse)`) that does not affect inline layout. `touch-manipulation` removes the 300 ms tap delay. `focus-visible` provides a saffron ring.

**SR-01 — Router-aware scroll restoration.** `<ScrollToTop />` (kept name for zero import churn) uses `useNavigationType()`:

- `PUSH` / `REPLACE` → instant scroll to top.
- `POP` → restore `window.scrollY` from `sessionStorage` keyed by `location.key`, via a bounded rAF loop (60 frames ≈ 1 s) that waits for article content to hydrate, then dispatches a synthetic `scroll` event so `useReadingProgress` repaints the progress bar at the restored percentage on the next frame.

`history.scrollRestoration` is set to `'manual'` so the browser and the controller cannot fight. Scroll writes are throttled to one rAF per scroll burst and wrapped in try/catch (sessionStorage quota / privacy mode safe).

### Code changes (Phase Q / R / S, 2026-05-28)

| File | Change |
|------|--------|
| `src/components/ScrollToTop.tsx` | Replaced unconditional scroll-to-top with router-type-aware restoration; manual scrollRestoration; rAF-throttled save; bounded restore + synthetic scroll dispatch |
| `src/components/language/CulturalTermTooltip.tsx` | Controlled Radix Tooltip; `role="button"` + `tabIndex={0}` + Enter/Space/Escape; expanded `::before` hit area on coarse pointers; `touch-manipulation`; `focus-visible` saffron ring. Inline preserved (MV-02 holds) |
| `src/components/navigation/HeaderNav.tsx` | Mobile header uses `<EnhancedLanguageSwitcher variant="compact" />` below `sm`; mobile bottom tabs add `pb-[env(safe-area-inset-bottom)]` + `min-w-0` per cell with `truncate` labels |
| `src/components/dev/NarrationDebugPanel.tsx` | Dev panel positioned above the mobile bottom tab bar (`bottom: calc(env(safe-area-inset-bottom) + 76px)`); `maxWidth: calc(100vw - 24px)`; removed forced `minWidth: 220` |

### Regression net

`src/__tests__/responsive/tap-target-and-scroll-restore.test.ts` (new):

- TA-01 source scan on `CulturalTermTooltip.tsx`: controlled tooltip; `tabIndex`/`role="button"`/`aria-expanded`/`onKeyDown`/Enter/Escape; `before:absolute` + `(pointer:coarse)]:before:inset-` + `touch-manipulation` + `focus-visible:`; MV-02 cross-check (still `relative inline`, no `inline-block`).
- SR-01 source scan on `ScrollToTop.tsx`: `useNavigationType` import; `'POP'` branch; `sessionStorage` keyed by `location.key`; `history.scrollRestoration = 'manual'`; `dispatchEvent(new Event('scroll'))`.
- Mount invariant: `<ScrollToTop />` mounted exactly once in `App.tsx`.
- MC-01: bottom tabs declare `pb-[env(safe-area-inset-bottom)]`; dev panel caps to `calc(100vw - 24px)` and references `safe-area-inset-bottom`; header uses `<EnhancedLanguageSwitcher variant="compact" />` below `sm`.

### Manual cross-browser sweep (pre-release)

On `/articles/satisar-springs-and-shifting-shores`, one DB article with long IAST tags, and one article with evidence tables, at 320 / 360 / 390 / 414 px:

- [ ] iOS Safari 17 / Android Chrome 124: `documentElement.scrollWidth === clientWidth`; no horizontal scrollbar.
- [ ] Header compact switcher fits; theme + menu controls remain ≥ 44 × 44.
- [ ] Cultural-term chip: tap opens tooltip; second tap or tap-outside closes; keyboard Tab focuses chip with visible ring; Enter/Space toggles; Escape closes.
- [ ] Article A → scroll halfway → Article B → Back: Article A reopens at the saved scroll Y within ≤ 1 s; reading progress bar matches restored Y on first paint (no 0 → N flash).
- [ ] Fresh in-app link to a new article still opens at top.
- [ ] Bottom tabs not covered by iOS home indicator; dev panel does not overlap bottom tabs.

### Accepted deltas

- Mobile header: language switcher is icon-only below `sm`; full label returns at `sm` and above.
- Dev panel: in production builds (`!import.meta.env.DEV`) the panel does not mount at all; only DEV preview sees the repositioned overlay.


## Phase U — Mobile Article Readability Recovery (2026-05-28)

Surgical follow-up to Phase T after the `overflow-x-clip` wrapper was found to
clip readable text on `/oceanic` article pages (384 px viewport). No DB or edge
work; presentation layer only.

### MV-02 invariants (extended)

- `OceanicArticlePage` now mirrors `ArticlePage`: `<article data-testid="article-body">`
  declares `overflow-x-clip` + `min-w-0` + `w-full`.
- Article card chain (`grid` → primary column → `Card` → `CardContent`) carries
  `min-w-0 w-full max-w-full` so the prose column can actually shrink below the
  intrinsic width of long unbroken tokens.
- `ProfessionalTextFormatter` h1/h2/h3/p/ul/li renderers carry
  `min-w-0 max-w-full break-words [overflow-wrap:break-word]`; h1 mobile ramp is
  `text-2xl sm:text-3xl md:text-4xl`.
- Duplicate leading title suppressed at render-time via
  `suppressLeadingTitle={pageTitle}` (source DB rows untouched; `stripLeadingTitle`
  matches first `<h1>` or `# ` heading using conservative normalization).
- Mobile (`max-width: 640px`) CSS uses `overflow-wrap: break-word` + `hyphens: auto`
  on `.article-content` p/li/h1-h3 (regression guard accepts `break-word|anywhere`).

### Regression net

- `src/__tests__/responsive/article-prose-overflow.test.ts` parameterized over
  both `ArticlePage` and `OceanicArticlePage`.
- `src/__tests__/responsive/article-overflow-360.test.ts` unchanged.
- Cross-browser visual sweep at 320/360/390/414 px remains a manual checkpoint.

---

## Phase V — CI guardrails (2026-05-28)

A 4-layer regression net for the article view. Additive only — zero changes to
production source under `src/components`, `src/pages`, `src/lib`, edge functions,
or DB.

### Layers

1. **Source-scan invariants (MV-01, MV-02)** — `bunx vitest run`. Static checks
   on Tailwind class contracts and `index.css` rules.
2. **DOM overflow (jsdom + width shim)** —
   `src/__tests__/responsive/article-dom-overflow.test.tsx`. Renders
   `ArticlePage` (real, with `CulturalTermTooltip` stubbed) and an
   `OceanicArticlePage` structural shell mirroring the Phase U wrapper chain;
   walks `[data-testid="article-body"]`, fails on any descendant where
   `scrollWidth > clientWidth + 1` outside sanctioned `overflow-x-auto`
   wrappers. Width shim in `src/test/setup.ts` parses inline style + Tailwind
   `min-w-[NNNpx]` / `w-[NNNpx]` hints — exactly the regression class Phase
   K/P/U fought. Includes a negative-control test asserting the shim flags a
   known-bad fixture.
3. **Playwright mobile E2E** — `e2e/article-mobile.spec.ts`. Loads
   `/articles/reassessing-ashoka-legacy` in Chromium, asserts no page-level
   horizontal scroll, `[data-testid="article-body"]` text length > 500, and
   no in-body overflow offenders. Viewport sweep: 320, 360, 384, 390, 414.
4. **Performance budget** — `e2e/article-perf.spec.ts`. CDP-throttled
   Fast-3G + 4× CPU. Measures `article-body` first-paint (MutationObserver
   mark) and LCP. Initial thresholds (calibrate on first green run, then
   freeze):
   - `ARTICLE_BODY_VISIBLE_MS = 2500`
   - `LCP_MS = 3000`

### Commands

```bash
bun run test         # layers 1 + 2 (Vitest)
bun run test:e2e     # layers 3 + 4 (Playwright; spawns `bun run dev`)
bun run test:perf    # layer 4 only
```

Playwright needs browser binaries on first run:

```bash
bunx playwright install chromium
```

### Out of scope (Phase W candidates)

- GitHub Actions workflow file (needs CI runner confirmation).
- Visual regression snapshots.
- Lighthouse CI dashboard.
- Multi-browser (WebKit / Firefox) matrix.

---

## Phase W — Desktop guardrail, hardened overflow, thematic OG (2026-05-28)

Surgical extension of Phase V. No production source touched.

### Layer 3 (Playwright) — desktop project added

- `e2e/article-desktop.spec.ts` sweeps **1024×768 / 1280×800 / 1440×900 / 1920×1080**.
- New `chromium-desktop` project in `playwright.config.ts`. `chromium-mobile` unchanged.
- Both projects share `e2e/_helpers/overflow.ts` (`collectOffenders` walker).

### Hardened overflow detection

Shared sanctioned-class regex (`src/test/overflow-rules.ts`,
`e2e/_helpers/overflow.ts`):

```
/\b(overflow-(?:x-)?(?:auto|scroll|hidden|clip)|snap-x|carousel|leaflet-container|map-container|chart-scroll|embla)\b/
```

Plus runtime checks for inline `overflow-x: auto|scroll|hidden|clip` and
(in Playwright) `getComputedStyle().overflowX`.

### New Layer 2 invariants

| Invariant | Spec | Status |
|---|---|---|
| Wide `<img>` constrained by `img { max-width:100% }` | Phase W positive | green |
| Wide `<img>` unconstrained → flagged | Phase W negative | green |
| `<table min-w-[≥360px]>` inside `overflow-x-auto` | Phase W positive | green |
| Bare wide `<table>` → flagged | Phase W negative | green |
| `<pre><code>` inside `overflow-x:auto` | Phase W positive | green |

### Thematic OG image contract (cross-ref: `docs/OG_IMAGE_SYSTEM.md`)

`supabase/functions/generate-article-og/index.ts` prompt rewritten:
- Title no longer rendered into the pixels (root cause of diacritic
  garbling — "Varáhamüola", "Ashóka").
- Explicit `NEGATIVE` block forbids text, glyphs, calligraphy, signage,
  watermarks, logos.
- `SUBJECT` block server-derived from `title + theme + colors.motif` —
  pure iconography.
- Palette, motif, no-photographs / no-faces preserved.
- `promptHash` change forces version bump on next regen.

### Commands (unchanged)

```bash
bun run test                                       # Vitest (28 specs)
bunx playwright test --project=chromium-mobile     # mobile sweep
bunx playwright test --project=chromium-desktop    # desktop sweep
```

---

## Phase T.1 — AI usage ledger (2026-06-07)

**Problem before T.1.** AI cost was visible only as a per-job aggregate on `srangam_admin_jobs.cost_usd` and as transient console lines from `_shared/observability.ts`. We could not answer:
- How much did Gemini cost us this week, split by function and model?
- Which `purpose` has the highest p95 latency?
- Which error class (`timeout`, `rate_limit`, `parse_fail`) dominates failures?

**Solution.** Append-only ledger table `public.srangam_ai_usage` (admin SELECT only, service_role INSERT only — no UPDATE/DELETE policies, per the immutable-production-data invariant). Schema:

```
function_name text, job_id uuid?, article_id uuid?, provider text, model text,
purpose text?, prompt_tokens int?, completion_tokens int?, cost_usd_estimate numeric(10,6),
latency_ms int?, ok bool, error_code text?, meta jsonb
```

Indexes: `(created_at desc)`, `(function_name, created_at desc)`, `(provider, model)`, partial on `(job_id) WHERE job_id IS NOT NULL`.

**Wiring.** `supabase/functions/_shared/ai-usage.ts` exports `logAIUsage(row)` — fire-and-forget, never throws. The three public entry points in `_shared/ai-provider.ts` (`aiExtractPlaces`, `aiExtractCitations`, `callImage`) accept `opts.telemetry: { function_name, job_id?, article_id?, purpose? }` and emit one row per attempt (success or failure, including retries and provider fallback hops — accurate cost accounting).

**Adopters at Phase T.1 cut.**
- `backfill-article-pins` → purpose `pin_extract`
- `extract-purana-references` → purpose `purana_extract`
- `backfill-bibliography` → purpose `bibliography_extract`

Other AI callers (image generation via `callImage`, future tag-gen) can adopt incrementally by passing a `telemetry` object — no provider-layer changes required.

**Verified 2026-06-07 04:15 UTC** end-to-end: pin-backfill smoke shot produced one ledger row with `provider=gemini, model=gemini-2.5-flash, purpose=pin_extract, prompt_tokens=6488, cost=$0.000487, latency_ms=26441, ok=true`.

**Phase T.2 (deferred).** A nightly `srangam_ai_usage_hourly_mv` rollup for an admin "AI spend" panel. Not implemented; greenlight required.

---

## Phase S.1 — Surgical RLS Healing (2026-06-07)

Scoped, audit-driven RLS tightening triggered by the `supabase_lov` scanner re-run after Phase T.1. Read-only codebase audit confirmed each change was zero-blast-radius for the FE/edge layer before any policy was touched.

### S.1.1 — `srangam_media_assets` — admin-only SELECT
- **Risk:** public SELECT exposed `cost_usd`, `gdrive_file_id`, `gdrive_share_url`, `prompt_hash` for every OG image ever generated.
- **Fix:** dropped `Public read active media assets`; replaced with `has_role(auth.uid(),'admin')` SELECT. Service-role writes (edge functions `generate-article-og`, `retire-og-image`) unaffected.
- **FE impact:** none. Public OG rendering reads `srangam_articles.og_image_url` and proxies via `gdrive-image-proxy`; never touches this table. Admin `GeographyMedia.tsx` still works (admin role).

### S.1.2 — `narration_analytics` — strict ownership INSERT (with NULL guard)
- **Risk:** prior policy `(true)` allowed anonymous/foreign inserts. Initial fix `auth.uid() = user_id` was still satisfiable with both sides NULL.
- **Fix:** `TO authenticated WITH CHECK (user_id IS NOT NULL AND auth.uid() = user_id)`. Closes anon spam vector and NULL-owner pollution.
- **FE impact:** none — zero `.from('narration_analytics')` consumers exist in `src/` or `supabase/functions/` (write-only dead path; kept for future analytics wiring).

### S.1.3 — `srangam_article_chapters` — published-only public SELECT
- **Risk:** public SELECT with `true` enabled draft-article→chapter enumeration via the FK.
- **Fix:** public SELECT now gated to rows whose parent `srangam_articles.status = 'published'` (mirrors `srangam_article_metadata`). Admin ALL untouched.

### S.1.4 — `srangam_markdown_sources` — intent lock
- Scanner self-confirmed as already secure (admin-only). Added `COMMENT ON TABLE` to lock the admin-only intent for future contributors; finding ignored with justification.

**Verification.** `supabase_lov` re-run shows S.1.1–S.1.4 resolved. Five new findings surfaced (see Phase S.2 below) — pattern repeats, not regressions of S.1.

## Phase S.2 — Proposed (awaiting greenlight)

Scanner exposes four sibling tables with the same `public SELECT true` pattern that S.1.3 closed on `srangam_article_chapters`:

- `srangam_article_bibliography`
- `srangam_article_evidence`
- `srangam_cross_references` (gate on **both** source and target article status)
- `srangam_purana_references`

Proposed surgical fix: replicate the S.1.3 pattern (public SELECT restricted to `status = 'published'` parents) in a single migration. **Pre-flight required:** grep each FE consumer to confirm no admin/draft path reads via the public role before flipping. Not executed in this turn.

## Invariants added (Phase S.1)

19. `srangam_media_assets` is admin-only read. Public OG path MUST go through `srangam_articles.og_image_url` + `gdrive-image-proxy`.
20. `narration_analytics` INSERT requires `user_id IS NOT NULL AND auth.uid() = user_id`. No anon insert, no NULL-owner insert.
21. Public reads on per-article child tables MUST be gated to `srangam_articles.status = 'published'` (chapters today; bibliography/evidence/cross_references/purana_references on Phase S.2 approval).

## Phase S.2 — Surgical RLS Healing — sibling tables (2026-06-07)

Replicates the Phase S.1.3 published-status gate on the four scanner-flagged sibling tables. Single migration, zero FE / edge edits. All consumers audited via `rg` pre-flight (see `.lovable/plan.md`).

### S.2.1 — `srangam_article_bibliography`
- Replaced `Public read article bibliography (USING true)` with `Public read article bibliography for published articles` — `EXISTS (SELECT 1 FROM srangam_articles a WHERE a.id = article_id AND a.status='published')`.

### S.2.2 — `srangam_article_evidence`
- Replaced `Evidence is publicly readable (USING true)` with `Public read article evidence for published articles` — same EXISTS pattern.

### S.2.3 — `srangam_cross_references`
- Replaced `Public read cross references (USING true)` with `Public read cross references between published articles` — requires BOTH `source_article_id` and `target_article_id` to reference a published article. NULL endpoints are hidden from public (admin ALL policy preserves access).

### S.2.4 — `srangam_purana_references`
- Added explicit `Admin read purana references` SELECT policy (`has_role(auth.uid(),'admin')`) — table previously had no admin SELECT and relied on the public `USING (true)` for admin reads.
- Replaced `Public read purana references (USING true)` with `Public read purana references for published articles`.

**Verification (2026-06-07).** Service-role parity query confirms every existing row already references a published article — zero data is hidden from public by the gate at deploy time:

| Table | Total rows | Public-visible after gate | Delta |
|---|---:|---:|---:|
| `srangam_article_bibliography` | 69 | 69 | 0 |
| `srangam_article_evidence` | 117 | 117 | 0 |
| `srangam_cross_references` | 1429 | 1429 | 0 |
| `srangam_purana_references` | 47 | 47 | 0 |

The gate is forward-protective: any future row attached to a draft article will be hidden from anon until the parent article publishes. Scanner findings `srangam_article_bibliography_public_read_unfiltered`, `srangam_article_evidence_public_read_unfiltered`, `srangam_cross_references_public_read_unfiltered`, `srangam_purana_references_public_read_unfiltered` all marked fixed.

### Invariant 22 (Phase S.2)
Public SELECT on every per-article child table (bibliography, evidence, chapters, metadata, cross_references, purana_references) MUST gate on parent `srangam_articles.status = 'published'`. Cross-reference-style tables with two article FKs MUST gate on **both** endpoints. Adding a new child table without this gate is a security regression.


---

## Phase X — Roles: a super admin and invited researchers (RBAC_RESEARCHERS_2026_10_08, RBAC_DOCS_2026_10_08, 2026-10-08)

The SQL is in the automaton repository: `docs/cloud/C7a_rbac_roles_2026-10-08.sql`,
`docs/cloud/C7_rbac_researchers_2026-10-08.sql`, and the checks in `docs/cloud/C7_checks_2026-10-08.sql`.
It is applied through the Lovable Cloud SQL editor, as S1-S4 were: no file in supabase/migrations,
no history row. What follows holds once C7 is applied. Before it, the site behaves as in Phase N
(`my_roles()` is missing, roles follow `has_role`, the new pages say C7 is not applied).

### X.1 — Roles
- `app_role` gains `super_admin` and `researcher` (C7a, in its own paste: PostgreSQL will not use a new
  enum value in the transaction that added it).
- `super_admin` is held by one account, always alongside `admin`, so every `has_role(auth.uid(),'admin')`
  policy and every `requireAdmin()` edge gate treats it exactly as before.
- `researcher` reads the working corpus in the modes `signed_in` and `readers` (`corpus_reader_allowed()`),
  and gains nothing else.

### X.2 — Who writes roles
- `"Only admins can manage roles"` (FOR ALL) is replaced by `"Only super admins can manage roles"`.
  `"Admins can view all roles"` (SELECT) stays. No site code writes `user_roles`.
- A trigger records every insert, update and delete on `user_roles` in `rbac.audit`, including changes
  made in the SQL editor (with no actor).

### X.3 — Invitations
- `rbac.invites` (schema `rbac`, not exposed; RLS on, no policies, no grants) keeps only the SHA-256 of
  each link token. One open invitation per email; a new one voids the old.
- Accepting needs the signed-in account's email to equal the invited one and to be confirmed (email
  verification is required, M.3), and the link to be open (not accepted, withdrawn or expired).

### X.4 — RPCs (Invariant 15)
- `anon`: `research_invite_peek` only (status, a masked email, the expiry; never the email itself).
- `authenticated`: `my_roles` (the caller's own roles only, so no enumeration, M.2), `is_super_admin`,
  `research_invite_accept`, and, each re-checking the caller for `super_admin`: `research_invite_create`,
  `research_invites_list`, `research_invite_revoke`, `rbac_members_list`, `researcher_remove`,
  `rbac_audit_list`, `corpus_access_mode`, `corpus_access_mode_set`.
- All SECURITY DEFINER with `SET search_path = ''`.

### Accepted (by design)
- `rbac.invites` and `rbac.audit` have RLS enabled and no policies: they are read only through the
  functions above, as the `corpus` schema is.

### Invariants added (Phase X)
23. Only `super_admin` writes `user_roles` from the site; the super admin also holds `admin`.
24. Invitation tokens are stored only as SHA-256; a link works once, for one confirmed address, until it expires.
25. The only RBAC function callable by `anon` is `research_invite_peek`.
26. Every change to `user_roles` is recorded in `rbac.audit`.

## Phase Y — Pictures and graphic novels of the working corpus (CORPUS_MEDIA_C8_2026_10_09, 2026-10-09)

The SQL is in the automaton repository: `docs/cloud/C8_corpus_media_2026-10-09.sql`, with its checks
in `docs/cloud/C8_checks_2026-10-09.sql`. It is applied through the Lovable Cloud SQL editor, as C4-C7
were: no file in supabase/migrations, no history row. The design is in `docs/CORPUS_MEDIA_2026-10-09.md`.
Before C8 and the function are in, `/corpus/images` and `/corpus/novels` say the pictures are not
available yet and the story pages are unchanged.

### Y.1 — Storage
- Two renditions of each picture (480 px and 1600 px JPEG) in the Srangam Shared Drive, folder
  "Srangam corpus media", created by the service account and NOT shared by link (no `permissions`
  call is ever made; `uploadToDrive({ shareAnyone: false })`). The originals stay on the desk.
- `corpus.media_files` maps (sha256, rendition) to the Drive file id; a picture is uploaded once.

### Y.2 — Reading (Invariant 15)
- `authenticated`: `corpus_reader_media`, `corpus_reader_novels`, `corpus_reader_novel`,
  `corpus_reader_media_file`. Each calls `corpus._reader_gate()` first. Readers see approved pictures
  and approved novels; `admin` / `super_admin` also see drafts. Retired is never returned.
- The bytes: `GET /functions/v1/corpus-media?sha=&r=` with the reader's JWT in `Authorization`. The
  function calls `corpus_reader_media_file` with that JWT (as the reader), and reads Drive only when
  it returns a file: 401 without a token, 403 when the gate refuses, 404 when not visible.
- `Cache-Control: private, max-age=2592000, immutable`, `Vary: Authorization`, ETag/304. The page keeps
  pictures in Cache Storage under the user's id; no token is ever put in a URL.

### Y.3 — Writing
- `service_role` only: `corpus_media_state`, `corpus_media_upsert`, `corpus_novels_upsert`,
  `corpus_media_retire`, `corpus_media_file_get`, `corpus_media_file_put`, `corpus_media_config_get`,
  `corpus_media_config_set`, reached only through `corpus-media` POST, HMAC-signed with
  `CORPUS_SYNC_SECRET` (the same scheme and secret as `corpus-ingest`), 5-minute clock window,
  6 MB body ceiling, every upload's bytes checked against the sha256 the desk declares.
- The site never writes pictures. Approval is a person's decision on the desk.

### Accepted (by design)
- Drive is not a CDN: the first view of each picture takes a moment (edge function, database
  check, Drive). Repeat views come from the browser.
- Files of retired pictures stay on Drive; C8 check D5 lists them for tidying by hand.

### Invariants added (Phase Y)
27. No corpus picture is shared by link or served without the reader's JWT and C8's visibility rule.
28. Only `service_role`, through the signed `corpus-media` POST, writes `corpus.media`, `corpus.media_files`, `corpus.novels`.
29. A picture row reaches the site only after both of its renditions are on Drive.

## Phase Z — The Researchers' Corner: requests to the desk, anthologies (CORNER_C9_2026_10_09, 2026-10-09)

The SQL is in the automaton repository: `docs/cloud/C9_researchers_corner_2026-10-09.sql`, with its checks
in `docs/cloud/C9_checks_2026-10-09.sql`; applied through the Lovable Cloud SQL editor, as C4-C8 were.
The design is in `docs/RESEARCHERS_CORNER_2026-10-09.md`.

### Z.1 — What the site may do
- Ask, decide, withdraw, make and publish anthologies: 12 SECURITY DEFINER functions for
  `authenticated` (`corner_me`, `corner_kinds`, `corner_request_create`, `corner_requests`,
  `corner_request_decide`, `corner_request_cancel`, `corner_settings_set`, `corner_collection_save`,
  `corner_collections`, `corner_collection`, `corner_collection_publish`, `corner_collection_retire`).
  Each passes the corpus gate (C5/C7) first; asking needs `researcher`, `admin` or `super_admin`;
  deciding and publishing need `admin` or `super_admin`; the settings need `super_admin`.
- A request is one of 16 fixed kinds, its parameters checked against the mirror (`corner._clean`).
  A researcher's paid request waits for an editor; nothing past the day's cap (India time) is approved.
- The site never generates anything and never calls a model.

### Z.2 — What the desk may do
- `service_role` only, through `corpus-desk` (POST, HMAC-signed with `CORPUS_SYNC_SECRET`):
  `corner_desk_pull`, `corner_desk_report`, `corner_desk_heartbeat`, `corner_desk_state`. The function
  reads no user token; the desk's worker re-checks every parameter against `context.db`, runs the desk's
  own scripts with argument lists (no shell, no free text on a command line), within the desk's spend cap.
- Results arrive as drafts through the mirror (C4) and the pictures (C8); approval stays a person's act.

### Accepted (by design)
- A request waits for the desk PC (every ten minutes while it is on); the Corner shows when it last came.
- An anthology is published to the readers of the working corpus only; a public page is a later decision.

### Invariants added (Phase Z)
30. The site never runs generation: every paid act is a row in `corner.requests`, carried out on the desk.
31. A researcher's paid request runs only after an editor approves it, within the day's cap.
32. Only `service_role`, through the signed `corpus-desk`, takes or reports requests.
33. A published anthology holds approved stories only.

## Phase AA — Fewer questions per page (LOAD_L1_2026_10_09, 2026-10-09)

Seen on the live site on 2026-10-09: every page asked `has_role` and `my_roles` three times each within a
few milliseconds (the auth listener and `getSession()` each started the same check), and the Pictures page
asked `corpus_reader_media` twice for the same rows (the text buttons' index and the list).

### AA.1 — What changed
- `AuthContext`: one role check per user at a time. Calls that arrive while it is on its way share its
  answer; `refreshRoles()` (after accepting an invitation) always asks anew; signing out forgets it.
  Later events (a token refresh, signing in again) still ask again, so a role changed since is seen.
- `/corpus/images`: with no text chosen, the list is the first rows of the index (the same function and
  order), so the database is asked once; a chosen text is asked for itself, as before.

### Invariants added (Phase AA)
34. At most one role question per signed-in user is on its way at any time; `refreshRoles` always asks.
35. The Pictures page asks `corpus_reader_media` once when no text is chosen.

## Phase AB — The Corner as it happens; Learn (STATE_LEARN_2026_10_09: CORNER_STATE_S1_2026_10_09, LEARN_T1_2026_10_09, 2026-10-09)

The SQL is in the automaton repository: `docs/cloud/C10a_corner_state_2026-10-09.sql` (a request's
progress, `corner_request_track`) and `docs/cloud/C11_learn_2026-10-09.sql` (schema `learn`), each with
its checks; the design is in `docs/RESEARCHER_EXPERIENCE_2026-10-09.md`.

### AB.1 — What the site may do
- Read the state of up to 100 of the viewer's own requests (editors: any) with `corner_request_track`;
  read the desk's report of the mirror and the pictures only as an editor (`corner_me().worker_info`).
- Learn: `learn_me`, `learn_summary`, `learn_mark` (exploration quests only), `learn_team` (editors).
  Each passes the corpus gate first and is open to researchers and editors only.
- The site still never generates anything, and a quest never starts a paid request by itself.

### AB.2 — Load
- The Corner's new parts live in `cornerState.ts` and `CornerState.tsx`, imported only by
  `/corpus/corner`; the story, picture and novel pages load no more than before.
- Live refresh runs only while a listed request is open (20 s); otherwise the desk's state every 5 min.

### Invariants added (Phase AB)
36. A request's progress comes from the desk only (`corner_desk_report`, service_role); the site only reads it.
37. Without C10a or C11 in the database, the Corner and Learn behave as before and show no error.
38. Auto quests are computed from the Corner's own records and cannot be marked by hand.
39. Only editors see other people's progress (`learn_team`) or the desk's sync report.

## Phase AC — The Corner level with the desk; email from nartiang.org (CORNER_C10_MAIL_2026_10_09, 2026-10-09)

The SQL is in the automaton repository: `docs/cloud/C10b_corner_kinds_2026-10-09.sql` (eight kinds of
request, `corner_ideas`, `corner_retired_pictures`) and `docs/cloud/C12_corner_mail_2026-10-09.sql` (the
outbox, each person's choice, `corner_mail_*`), each with its checks. The edge function
`supabase/functions/corner-mail` is `docs/cloud/E1_corner-mail` (index.ts, lib.ts), copied in unchanged.

### AC.1 — What the site may do
- Ask the desk, as requests like any other (`corner_request_create`, checked by `corner._clean` and again
  by the desk): edit a story, a picture's words or a graphic novel's page (only the fields that changed),
  check a story again, ideas for pictures or a cover, draw one of those ideas, draw a novel's cast or every
  page again (`redo`), and, as an editor, restore a retired picture.
- Read the ideas the desk proposed for a text (`corner_ideas`) and, as an editor, a text's retired pictures
  (`corner_retired_pictures`).
- Read and set one's own email choice (`corner_mail_prefs`, `corner_mail_prefs_set`); editors read the
  queue (`corner_mail_state`); the super admin turns email on or off and sets From, Reply-to and the
  site's address (`corner_settings_set`), and queues an invitation's email right after making it
  (`corner_mail_invite`: the token is in the page's memory only, as before; the mailto path stays).
- Ask `corner-mail` to send what is waiting (`{action: 'flush'}` with the person's own JWT) after a
  request or an editor's decision. It answers with counts only: the site never sees an address, a body
  or the Resend key.

### AC.2 — Load
- The edit forms are `DeskEdit.tsx`, loaded when Edit is clicked; the reading pages load the mail code
  only after a request is made. The Corner's new panels are `CornerPanels.tsx`, loaded when first shown.
- Measured (vite build): the entry and the story, picture and novel pages' own chunks within about
  0.1 kB of before; DeskActions 4.9 -> 6.9 kB and the Corner's shared chunk 16.0 -> 17.8 kB; CorpusCorner
  51.1 -> 54.4 kB (CornerPanels 15.3 kB and DeskEdit 3.9 kB load on first use).

### Invariants added (Phase AC)
40. Before C10b the pages offer none of its kinds (`corner_kinds()` must list a kind first); before C12
    no email control is shown anywhere.
41. An edit sends only the fields that changed; a researcher is never offered Edit on an approved story,
    picture, novel or page (and the database refuses it).
42. Sending the waiting emails is fire and forget: a missing or failing `corner-mail` never shows an
    error and never holds up a request.
43. An invitation's link reaches the outbox only through `corner_mail_invite`, called by the super admin
    with the token in hand; the database wipes the link once the email is sent or given up.

## Phase AD - The working corpus in the navigation, by role (NAV_RBAC_2026_10_10, 2026-10-10)

Until now the header linked to the working corpus nowhere: a researcher reached it only through the
invitation page, the sign-in redirect or a typed address, and Learn only from the corpus's own tabs. The
header showed "Admin" to everyone, signed in or not.

### AD.1 - What the navigation shows
- **Signed out:** "Sign in" (`/auth`, which sends an admin on to the admin pages and anyone else to the
  corpus). No corpus link and no question to the database.
- **A researcher, an admin or the super admin** (the roles AuthContext already holds, no extra request):
  - the header's "Corpus" menu: Library, Stories, Names, Pictures, Graphic novels, Researchers' Corner,
    Learn, Published texts;
  - the same section in the phone's menu sheet;
  - a "Corpus" tab in the phone's bottom bar.
- **"Admin"** (header and menu sheet): admins and the super admin only.
- **A signed-in account with none of those roles** asks `corpus_reader_allowed()` once (kept ten
  minutes). This is how a reader list, or the 'signed_in' access mode, shows the menu.
- **The admin sidebar** has a "Working corpus" group: Library, Corner (ask the desk), Learn.
- **The corpus home** says where to start: Learn and the Researchers' Corner.

### AD.2 - Load
- `CorpusMenu.tsx` and `corpusAccess.ts` are in the entry (they decide what the header shows): +4.6 kB
  (+1.3 kB gzip), measured with vite build. Popover and Button were in the entry already.

### Invariants added (Phase AD)
44. The menus never decide who reads the corpus: every corpus page still asks the database, and a
    refusal is shown as before.
45. The corpus menu, tab and sheet section appear only when the account may read the corpus. They do
    not appear signed out, nor while the roles are still being read.
46. "Admin" appears only to admins and the super admin; "Sign in" only while signed out, once the
    session is read.

## Phase AE - The Corner, guided (CORNER_UX_U1_2026_10_10, 2026-10-10)

Ask the desk was a wall of eleven forms under one list of texts, all shown before a text was chosen
(each saying "Choose a text first."). Passages had to be typed as numbers (25.2), and the forms'
placeholders looked like values already filled in. The Reply-to field of the email settings showed
desk@nartiang.org as its placeholder: it looked saved, and nartiang.org receives no mail.

### AE.1 - What Ask the desk does now
- **The offering so far** (one quiet line): texts in English, passages translated, stories told,
  pictures, graphic novels, anthologies published, requests done this week (from `corner_offering()`
  once the database has it, docs/cloud/C13 in the automaton repo; before that, from the texts alone),
  and how many texts wait for their first story (from the texts, as the list counts them). No names
  and no ranks.
- **Before a text is chosen:** no forms. "Where to begin": the texts with English and no story yet
  (the most English first), the text chosen last time on this browser (offered, never chosen for the
  researcher), and "Surprise me". The list of texts is grouped: waiting for their first story, with
  stories.
- **After:** what the text has (Hindi, stories by status, pictures, graphic novels; links to read it,
  its stories, its pictures); "What would you like to make?" (a story, a picture, a graphic novel,
  everything; `?goal=`, or the goal of `?kind=`); and "Ready in this text": what can be asked for now
  (find its episodes, write a proposed episode, a picture for a story without one, a graphic novel of an
  approved story without one, ideas for its first pictures), at most four, each with its estimate and
  "Set it up". "Find its episodes" only when the text has no story of any status. The picture, novel and
  ideas suggestions only for a viewer shown the work in progress (an editor; a researcher once C13 is
  in), since otherwise "none" may only mean "none approved yet".
- **What to make** hides the other goals' forms without unmounting them: a note typed, or a request's
  answer, is still there when its goal is shown again.
- **Set it up** only fills the form, goes to it and puts the cursor in it. Every request is still made
  by its own form's button, at the estimate the form shows.
- **Passages chosen in the text:** "Choose them in the text" (a story) and "Choose it in the text" (a
  picture) open the text a reader page at a time (`corpus_reader_page`, the reader's own query), each
  passage with its reference and first English words. "From here", "To here", "This one" fill the
  reference; only a passage the desk takes can be chosen (translated, and not a running head or front
  matter, as corner._passage_ok); the range's length is shown, and more than 60 is flagged before the
  desk is asked. A picture's brief starts from the passage's English, and follows the passage chosen
  until the researcher writes in it. Choosing another text clears the passages chosen. The picker is
  its own chunk, loaded when first opened.
- **After a request:** a line pointing to Learn, where it counts. An empty My requests points there too.
- **Email settings:** Reply-to's placeholder is "an inbox you read", and its hint says why an address at
  nartiang.org loses every reply (no MX record). The site's address placeholder says "such as".
- **Anthologies:** a researcher's anthology editor offers approved stories only, as
  `corner_collection_save` accepts from her (once C13 shows her drafts, they are still not offered
  there). Editors see drafts too, as before.

### AE.2 - Load
- The Corner's chunk: 54,421 to 71,330 bytes (21.2 kB gzip), measured with vite build. The picker is a
  separate 5,333-byte chunk. The entry is unchanged (565,270 bytes).
- No question to the database on page load beyond what the Corner asked before, except
  `corner_offering()` (one row, once per five minutes).

### Invariants added (Phase AE)
47. Nothing in the guide asks the desk for anything: suggestions, "Set it up", the passage picker and
    "Surprise me" only fill forms or choose a text. A request is made only by a form's "Ask the desk".
48. The guide shows only what the database returns to this viewer and offers a kind only when
    `corner_kinds()` lets this viewer ask for it; the database still checks every request.
49. What is remembered is remembered on this browser only (the last text), every read and write of it
    guarded; a private window or blocked storage changes nothing but the "Continue with" button.

## Phase AF - English made from a misread reading, marked (PROVISIONAL_EN_2026_10_14, 2026-10-14)

The automaton's ledger of what of the translation is redeemed (scripts/redeem.py, REDEEM_2026_10_14) found, on
14 Oct, 4,062 of 23,264 English verses (17%) made from Sanskrit the scanner misread: Latin letters among the
Devanagari. The reader showed a whole misread line muted (READER_MARKS_2026_10_07), but a verse with a few Latin
letters inside its Devanagari, and its English, looked like any other.

### AF.1 - What the reader does now
- **"provisional English"**, a small chip at the foot of a passage, when the passage has English and its
  Sanskrit carries the debris: eight or more Devanagari signs and a Latin word among them (a letter followed by
  a letter or a stray ' ! "). It is the automaton's own test (redeem.py, repair_text.JUNK), so the site and the
  ledger agree. Its tooltip says why: the scanner misread letters of the verse, the English was made from that
  reading, and it will be translated again once the scan is repaired.
- **About this passage** says the same, under "English".
- Not marked: a clean verse; a verse with no English yet ("Not translated yet."); the book's own English (no
  Devanagari); a single stray letter; and nothing when the reader has hidden the English.
- `madeFromMisread()` and `PROVISIONAL_NOTE` are in `src/lib/corpusDisplay.ts`, pure, beside the other display
  rules. Nothing stored is changed: the Sanskrit and the English are shown as published.

### AF.2 - Load
- The change is in the reader's shared chunk (about 14.7 kB, measured with vite build); the entry is unchanged.
  No question to the database: the test runs on the Sanskrit the reader already has.

### Invariants added (Phase AF)
50. A passage is marked "provisional English" only when it has English and its Sanskrit passes the automaton's
    debris test; the mark never hides, changes or reorders what is published.
51. The reader's test and the automaton's are the same rule (eight Devanagari signs and a Latin word); a change to
    one is a change to the other, with the tests of both.

## Phase AG - Where the Sanskrit comes from, named (READER_SOURCES_2026_10_14, 2026-10-14)

The reader said "OCR confidence 52%" for every passage of MBh01, and marked 267 of its verses "the printed page was
hard to read". MBh01 is the BORI Critical Edition's own e-text (from GRETIL): nothing in it was read from a scan.
Its quality score is the automaton's OCR formula (0.6 x the share of Devanagari signs + 0.4 x the dandas), and the
e-text writes no dandas, so it scored 0.48 to 0.58 whatever its quality. The automaton now records the e-text's
engine and its e-text value, 0.98 (heal_etext_meta.py, ETEXT_META_2026_10_14; mirrored 14 Oct, 21:12). The reader
still called that "OCR confidence".

### AG.1 - What the reader does now
- `readingOf(engine)` (src/lib/corpusDisplay.ts, pure) names where a passage's Sanskrit comes from, from the
  mirror's `ocr_engine`: "the BORI Critical Edition e-text (from GRETIL)" (gretil-bori-etext), "an e-text, typed
  from the edition" (another gretil or etext engine), "read from the scan by a vision model"
  (gemini-vision:...), "read from the scan by Tesseract OCR" (tesseract, tesseract-fallback), "read from the scan,
  then cut into verses again" (resegment-...).
- **An e-text:** About this passage says "Source: the BORI Critical Edition e-text (from GRETIL)", with no OCR
  confidence, and "Typed from the edition (an e-text) and translated by machine; not reviewed." It is never
  marked "hard-to-read scan".
- **A scan:** its reader beside its confidence ("read from the scan by Tesseract OCR; OCR confidence 45%: the
  printed page was hard to read"); the chip as before.
- **No engine recorded** (19,700 passages of 43 texts went in before it was recorded): as before.

### AG.2 - The database
- One read-only function, `public.corpus_reader_sources(p_doc)` (docs/cloud/C17_reader_sources_2026-10-14.sql in
  the automaton repo): the live passages of one text counted by page and engine. It asks `corpus._reader_gate()`
  first, as the C5 reader functions do: signed-in readers only; SECURITY DEFINER, search_path ''. Nothing else
  changes; `corpus_reader_page` and what it returns are as they were.
- The corpus reader (/corpus/:docCode) asks it once a text (cached 10 minutes) and labels each page by the engine
  of most of its passages (`readingsByPage`). Until C17 is pasted the call fails and the reader shows what it
  showed before.
- The public reader (/texts/:docCode) reads srangam_text_passages, which has no engine: unchanged.

### AG.3 - Load
- One small call a text, after the text's first page. The change sits in the reader's lazy chunks (the shared
  reader chunk about 15.0 kB, measured with vite build); the entry chunk does not carry it.

### Invariants added (Phase AG)
52. A passage whose recorded engine is an e-text is never called "OCR" and never marked a hard-to-read scan; a
    passage without a recorded engine is shown exactly as before.
53. Where the Sanskrit comes from is read from the mirror (`corpus.passages.ocr_engine`, through C17), never guessed
    from the text's name or its quality score.

## Phase AH - The edition's own matter, folded (CLASSIFY_HINDI_2026_10_16, 2026-10-16)

The automaton found, on 16 Oct, that an edition's own Hindi had been translated as if it were the Sanskrit: of the
Karanagama's passages that read as Hindi (the editor's translation under each verse, his preface), 194 carried
English made from the Hindi, and the mirror's copy of the text 291 (and 132 Hindi rows on such passages). Its
classification stage now tags such passages `frontmatter`, the label it gives "genuine English/Hindi body text and
front matter" (scripts/classify_hindi.py, scripts/edition_hindi.py in the automaton repo), so the translators leave
them out.

### AH.1 - What the reader does now
- A passage typed `frontmatter` is folded, like scanner noise: one line, "The edition's own matter, not the
  Sanskrit.", with "Show it". Shown, it never says "Not translated yet.": it is not the Sanskrit, and is not to be
  translated.
- Its note (the chip's tooltip, and "Kind" in About this passage) says what it is: the edition's front matter, or
  its editor's translation or notes in a modern language.
- A verse without English still says "Not translated yet."; scanner noise and a colophon are as before.
- The public reader (/texts/:docCode) reads srangam_text_passages, which publish_srangam.py fills without noise
  and frontmatter: unchanged. The change is for the corpus reader (/corpus/:docCode).

### AH.2 - Load
- No question to the database; the rule runs on the type the reader already has. The change is a few lines of
  the reader's shared chunk.

### Invariants added (Phase AH)
54. A passage typed `frontmatter` is folded until asked for and never says "Not translated yet."; the fold hides,
    changes or reorders nothing that is published.
55. A passage's kind comes from the automaton's classification stage (classify_frontmatter.py for English,
    classify_hindi.py for an edition's own Hindi); the reader never guesses a passage's language.

## Phase AI - A printed ornament is not the scanner's debris (ORNAMENT_2026_10_16, 2026-10-16)

Lovable found, on 16 Oct, clean verses labelled "provisional English": verses printed next to an ornament. The vision
OCR writes an ornamental rule of the page as a line of its own, "<decorative line>"; the reader hides that line and
draws a short rule (READER_MARKS_2026_10_07). The provisional test (PROVISIONAL_EN_2026_10_14, invariant 51)
looked for a Latin word in the whole Sanskrit, the marker included, so the marker's own words made the verse look
misread. The automaton's tests had the same fault (scholar_translate.readiness left such a verse out as "OCR
debris"; redeem.py counted its English as made from a misread reading); they are mended in the same release
(ORNAMENT_2026_10_16 in the automaton repo). In data/context.db three verses carry the marker on a line of its own:
the Markandeya Purana 1.4 and 1.6, and the Tantric Texts series 135.1.

### AI.1 - What the reader does now
- madeFromMisread() sets aside the lines that are only the marker (splitDecoration, the reader's own rule) before
  it looks for a Latin word. Such a verse is not called provisional; the rule is drawn as before.
- The marker inside a line of text, and any other Latin word among the Devanagari, is debris as before: the chip
  and the "About this passage" line stay.

### AI.2 - Load
- No question to the database; one call of an existing pure function on text the reader already has.

### Invariants added (Phase AI)
56. A line that is only the OCR's ornament marker is never read as the scanner's debris: the reader's provisional
    test and the automaton's (scholar_translate.readiness, redeem.classify) set it aside alike; a Latin word anywhere
    else is debris as before.

## Phase AJ - The tests wait as a busy computer needs (TEST_WAIT_2026_10_16, 2026-10-16)

On 16 Oct the suite was run while the automaton's benchmark was running. Six tests failed in one run (reader-nav and
texts-reader at Vitest's 5 s test timeout; a link not yet shown), one other in the next (corner-mail: the Settings
checkbox not found within Testing Library's 1 s), the jsdom environment taking 527 s over 41 files. The failures moved
between runs and none was in the code the ornament release changed (Phase AI): the waits were too short for a busy
computer, not the pages wrong.

### AJ.1 - What changes
- src/test/setup.ts: configure({ asyncUtilTimeout: 5000 }) (@testing-library/react, passed to @testing-library/dom):
  findBy* and waitFor wait up to 5 s.
- vitest.config.ts: testTimeout 20000.
- src/__tests__/test-wait.test.ts: the two settings asserted (2 tests).
- A test that is wrong still fails, a few seconds later. Nothing the site builds or serves changes.

### Invariants added (Phase AJ)
57. The suite's waits are set once, in the setup and the config (5 s for an element to appear, 20 s for a test), not
    test by test; a test that needs more says why in a comment.

## Phase AK - The scholarly editions, open to everyone (EDITIONS_SITE_2026_10_18, 2026-10-18)

Asked on 18 Oct: the scholarly works on Srangam "for max effect and distribution", the GRETIL texts published with
their credit. The automaton's scholarly English (the Sanskrit beside an English in the register of an unabridged
translation, notes at each chapter's end, a dagger on what a person has not yet read) was on the PC only.

### AK.1 - What changes
- The automaton's scripts/publish_editions.py writes each edition named in its configs/editions.json as a static
  page, public/scholarly/<slug>.html, with public/scholarly/index.json. Each page carries a bar back to /editions, the
  credits of its Sanskrit (GRETIL's file, its data entry, CC BY-NC-SA 4.0) and the licence of its English, and its
  canonical address. A text held in repair or withdrawn, a witness without its source and licence, or an edition
  with no scholarly English is refused there; nothing is published by this repo's code.
- src/pages/Editions.tsx at /editions, src/lib/editions.ts: the list from the index, each edition with its counts,
  credits and a link to its page. No index yet (404, or the site's own page answering for it) is "none yet"; any
  other failure is shown as a failure. An entry with an unsafe file or a non-https link is dropped.
- public/config/nav.config.json: "Editions" in the header for everyone (and so in the phone's menu);
  src/components/navigation/CorpusMenu.tsx: "Scholarly editions" in the Corpus menu; public/sitemap.xml: /editions.
- src/__tests__/editions-page.test.tsx (4 tests).

### AK.2 - Load
- /editions reads one small JSON file (cached five minutes); an edition is a static page of about 1 MB, with no
  script, served as it is. No question to the database.

### Invariants added (Phase AK)
58. An edition on /editions is a static file the automaton published from its own config, with its sources credited
    and its licence stated; the page links only to /scholarly/<slug>.html and to https addresses, and a failed load
    is never shown as an empty list.

## Phase AL - The scholarly English in the reader (SCHOLAR_READER_2026_10_18, 2026-10-18)

Asked on 18 Oct: "why is only 1 scholarly text available on srangam.. i thought we had a complete mirror from local
to srangam.. like a react based browser through our local db". The mirror (8 Oct) carried every live text's working
English, Hindi, names, stories and vectors; the automaton's scholarly English (14 Oct) came after it and reached the
site only as a static edition (/editions, Phase AK).

### AL.1 - What changes
- The automaton's corpus_sync.py (SCHOLAR_MIRROR_2026_10_18) sends a verse's scholarly English into
  corpus.translations beside the Hindi: lang `en-x-scholar` (the English; translation_score its fidelity,
  translation_qa its fluency) and `en-x-scholar-meta` (JSON: status, flag, accepted, judge, notes, doubts, range,
  with). Only a verse's latest version, made from its Sanskrit as it reads now, not rejected by a person. Every reader
  function asks for lang `hi`, so nothing shown changed until the reader asked for the new rows.
- docs/cloud/C18 (automaton repo): `public.corpus_reader_scholar(p_doc, p_offset, p_limit)`, the scholarly rows of
  the window corpus_reader_page reads, and `public.corpus_reader_scholar_count(p_doc)`; both behind the reader's gate
  (signed-in readers), SECURITY DEFINER, search_path ''.
- src/lib/corpusMirror.ts: loadMirrorScholar, loadMirrorScholarCount. src/lib/scholarReading.ts: the rows parsed
  defensively (a malformed meta row gives the English alone), *terms* as italics without HTML, the engines named, a
  verse's standing (judged faithful, flagged by the judge, the Sanskrit in doubt, read by a person).
- src/components/reader/ScholarEnglish.tsx: the scholarly English, labelled, its standing as a chip, its notes,
  doubts, maker and judge in a popover; a verse whose sentence is given with an earlier verse says so.
- src/components/reader/PassageBlock.tsx: the scholarly English above the working English, which folds under it
  ("Working English (machine)"); a verse with a scholarly English is never "Not translated yet". Without one, as before.
- src/pages/corpus/CorpusDoc.tsx: the count once a text, the page's rows only for a text that has them (and the next
  page's prefetched); the header's "N in scholarly English" and a line saying what it is.
- src/__tests__/reader-scholar.test.tsx (16 tests).

### AL.2 - Load
- One small call a text (the count). For a text with scholarly English, one more call a page (50 passages, two
  primary-key lookups each), prefetched with the next page. A text without it asks nothing more. Before C18 is pasted
  the count fails quietly and the reader is exactly as before.

### Invariants added (Phase AL)
59. The reader shows a scholarly English only from the mirror's own rows (corpus_reader_scholar), labelled as such
    with its standing; it never renders their text as HTML, a malformed row never breaks a page, and a reader without
    C18 is the reader as it was.

## Phase AM - An e-text's noise is not a scanner's (ETEXT_NOISE_2026_10_21, 2026-10-21)

Found on 21 Oct, reading the Surya Siddhanta's e-text witness (GRETIL; Michio Yano's input): eleven lines of
GRETIL's English header ("Header", "Contribution: Michio Yano", "Source:", ... "Text") had stood on its page 1 as
Sanskrit verses. The automaton's mend_witness.py (WITNESS_MEND_2026_10_21) keeps them in Latin letters, typed noise,
so the reader folds them; but the reader called them "Scanner noise, not text.", and an e-text has no scanner.

### AM.1 - What changes
- src/components/reader/PassageBlock.tsx: a passage typed noise whose reading is an e-text (readingOf: kind etext,
  not a scan) is folded as before and says "Not the text: the e-text's own header or notes."; its note
  (TYPE_NOTES.etext_noise) and its "About" say what it is. A scan's noise, and noise whose reading is not recorded,
  are "Scanner noise, not text." as before. Nothing stored changes; nothing more is asked of the database.
- src/__tests__/reader-etext-noise.test.tsx (2 tests).

### Invariants added (Phase AM)
60. The reader names what it folds by where the text came from: noise in an e-text is the e-text's own matter, never
    a scanner's; noise in a scan, or where the source is not recorded, is scanner noise as before.

## Phase AN - One canonical a page; retired duplicates redirect (SEO_GSC_2026_10_22, 2026-10-22)

Found on 22 Oct, reading Search Console's `nartiang.org` domain property (it includes srangam.nartiang.org) URL by
URL: 62 srangam pages "Discovered - currently not indexed" (never crawled), 4 "Crawled - currently not indexed",
and one soft 404, `/articles/shiva-bunjil-altair-connections`. Two causes in this repo:
- index.html carried a static `<link rel="canonical" href="https://srangam.nartiang.org">` (since Feb 2026) and a
  static og:url. Helmet adds each page's own canonical but never removes a tag it did not write, so every page
  rendered TWO canonicals, the homepage's first: Google ignores both or folds the page into the homepage.
  nartiang.org removed the same tag on 2026-07-04 for the same reason.
- The three duplicates retired by consolidate_03_merge_duplicates.sql (status draft, 2026-09-06) still answered
  "Article not found" at HTTP 200, and all three were still in public/sitemap.xml (the edge function had already
  dropped them). Unknown routes (NotFound) and not-found articles carried no noindex.
Lovable now pre-renders published pages for verified crawlers (its docs, read 2026-10-22), so these tags are exactly
what Google reads. Full record: docs/SEO_GSC_STATUS_2026-10-22.md.

### AN.1 - What changes
- index.html: the static canonical and og:url removed (comment says why); description, og:title, og:description,
  twitter:title and twitter:description carry data-rh="true", so a page's Helmet replaces them instead of adding a
  second copy. Pages without a Helmet keep them as before.
- src/pages/articles/ArticlesRouter.tsx: shiva-bunjil-altair-connections -> celestial-bridge-shaivism-bunjil,
  vishnu-shiva-hari-hara -> har-har-hari-hari, deep-dive-indoiranian-origins -> asura-exiles-mitanni
  (<Navigate replace>; static segments outrank :slug).
- src/components/oceanic/article/ArticleError.tsx: "Article not found" carries noindex, follow (timeouts and other
  errors do not). src/pages/NotFound.tsx: a title and noindex, follow.
- public/sitemap.xml: the three retired slugs removed (77 -> 74 URLs). Nothing else in it changed.
- Nothing stored changes; nothing more is asked of the database.

### AN.2 - Not done, named
- `/editions` is in public/sitemap.xml (added by hand on 18 Oct) but not in the generate-sitemap edge function, so
  `node scripts/refresh-sitemap.mjs` would drop it. Add it to the function's static list (an edge deploy) before the
  next refresh; until then run the script with --check only.
- tsc reports one error that predates this phase: src/pages/Editions.tsx(111,78) TS2339 'error' on EditionsResult.

### Invariants added (Phase AN)
61. index.html carries no canonical and no og:url: every page owns its canonical through Helmet, and a fallback meta
    tag that a page also sets carries data-rh="true" so the page's own replaces it.
62. A retired article never answers "not found" to a URL Google knows: a merged duplicate redirects to the article it
    duplicated, and leaves the sitemap in the same change.
63. A page that says "not found" says noindex.

## Phase AO - Named together, on a name's page (NAME_LINKS_SITE_2026_10_23, 2026-10-23)

The desk now stores which names its texts name in one passage (the automaton's scripts/entity_links.py). The site
holds the same mentions already (corpus.mentions, mirrored), so it counts the same pairs itself: docs/cloud/C20 in the
automaton repo adds the materialized view corpus.name_links (two names in one passage of a live text; a passage
naming more than 12 names left out as a list, as on the desk), refreshed nightly by pg_cron at 04:40 UTC, and
public.corpus_reader_name_links(p_canonical, k) behind the reader gate.

### AO.1 - What changes
- src/lib/corpusLibrary.ts: NameLink and loadNameLinks (at most 50).
- src/pages/corpus/CorpusNames.tsx: a name's page lists "Named together with": each name, its passages and texts, a
  link to its own page and "first together" to the first passage that names both. The line under the heading says
  that being named together is not a kinship. The section is not shown until C20 is applied, nor when no name is
  named with it; the passages below are as before.
- src/__tests__/corpus-name-links.test.tsx: new (4 tests).
- Nothing stored changes on the site but C20's view and function; the desk sends nothing new.

### AO.2 - Not done, named
- The kinships the indexes state and Raychaudhuri's claims ("What the scholars say") are on the desk only; they come
  to this page with the claims' mirror (B2) and the decision H2 for the indexes' relations.

### Invariants added (Phase AO)
64. A name's page never presents two names named together as related: the count of shared passages is said to be a
    co-occurrence, and a kinship appears only with its source.

## Phase AP - The scholarly English as the desk has it: every text, and each as prose (SCHOLAR_SITE_2026_10_25, 2026-10-25)

Asked on 25 Oct: "why isnt scholary and prose available on srangam? i thought we were getting the best bits of our
local app on srangam online." The desk has /scholar (every text with a scholarly English, with its counts) and
/scholar/<doc>/prose (the text read as a book). The site had the scholarly English only verse by verse inside the
reader (Phase AL) and in two static editions (Phase AK); nothing listed the texts that have it, nothing read it as
prose, and the library did not say which texts have it.

### AP.1 - What changes
- docs/cloud/C22 in the automaton repo: a partial index on the live scholarly rows, and two reader functions behind
  the gate: corpus_reader_scholar_docs() (every live text with a scholarly English: its verses, flagged, accepted,
  mean fidelity, first such verse and its place in the reader) and corpus_reader_scholar_prose(doc, page, idx, n)
  (one text's scholarly rows in reading order, at most 500 a call, after a (page, idx)).
- src/lib/scholarSite.ts: the loaders; the chapters as the edition makes them (export_html.py _ref_chapters and
  _section_key: the verses' own two-part references when half or more carry one, a heading with the next verse, a
  colophon with the one before; else a numeric chapter; else the scan page); the paragraphs (a speaker begins one, eight
  verses at most); each note numbered after its anchor's first appearance, the translator's doubt last.
- src/pages/corpus/CorpusScholarly.tsx: /corpus/scholarly, every text in scholarly English with its counts, "As prose"
  and "Verse by verse, beside the Sanskrit" (the reader at its first such verse).
- src/pages/corpus/CorpusProse.tsx: /corpus/:docCode/prose, chapter by chapter; each verse number opens the verse
  beside its Sanskrit (?at=); the notes at each chapter's end; a flagged verse underlined, its standing as its title;
  PROSE_BATCH (300) rows a call, the rest as the reader nears the end or on "Read on".
- src/App.tsx: the two routes (before /corpus/:docCode). src/components/corpus/CorpusNav.tsx: the tab "Scholarly
  English" (current on both pages; Library no longer claims /corpus/scholarly). src/components/navigation/CorpusMenu.tsx:
  the same in the Corpus menu. src/pages/corpus/CorpusDoc.tsx: "read it as prose" beside the header's count.
- src/lib/editions.ts, src/pages/Editions.tsx: an edition's prose page (public/scholarly/<slug>-prose.html, written by
  the automaton's publish_editions.py with PROSE_EDITION_2026_10_25) is linked when the index names it, and only its
  own. Editions.tsx read r.error on a union that the site's tsconfig (no strictNullChecks) does not narrow on !r.ok:
  `npm run typecheck` failed there since Phase AK; it now reads `'error' in r`.
- src/__tests__/scholar-site.test.tsx: new.
- Until C22 is pasted both pages say so (the reader and the editions are as before); nothing else asks for it.

### AP.2 - Not done, named
- Search over the scholarly English (words and meaning) still reads the working English (X1c).
- The Hayasirsa's 1,431 verses are held while the text is in repair, and the Karanagama's 1,018 are withdrawn; they
  reach these pages when the desk releases them.

### Invariants added (Phase AP)
65. The scholarly English is shown only from the mirror's own rows, labelled as such and as machine translation; a
    verse flagged by the judge and not yet read by a person is marked wherever it is read (verse by verse or as prose),
    and the prose never shows a verse given with an earlier one twice.

## Phase AQ - The genealogies of the indexes, each step with what it rests on (INDEX_SITE_2026_10_25, 2026-10-25)

Asked on 25 Oct: "i thought ill see the geneaologies of kings on a react front end and our carefully built db mirrored
from local to supabase!" The desk reads the kinships of three indexes of names (the Purana Index, Soerensen's index to
the Mahabharata, the Vedic Index: kin_index.py), checks each against the Sanskrit verse it cites (vamsa_check.py) and
against our own passages (entity_links), and draws the lines of descent (/vamsa). None of it was on the site.

### AQ.1 - What changes
- docs/cloud/C21 in the automaton repo: seven tables in the private schema corpus (index_texts, index_persons,
  index_steps, index_statements, index_lines, index_verses, index_meta), filled by the PC's scripts/index_sync.py
  through the edge function corpus-index (HMAC-signed with CORPUS_SYNC_SECRET, as corpus-ingest), and five reader
  functions behind the readers' gate: corpus_reader_index_overview(), corpus_reader_index_lines(source),
  corpus_reader_index_find(fold, source, k), corpus_reader_index_tree(source, entry, via, down),
  corpus_reader_index_of_name(canonical). The overview, a tree and a name come as one row (result jsonb).
- supabase/functions/corpus-index/{index.ts, lib.ts}: new; the desk's signed door (hello, manifest, keys, ingest,
  delete), each one call of a C21 service function as service_role; the browser never calls it.
- src/lib/indexSite.ts: the loaders; the head word folded as the desk folds it (relations_view.fold of split_mark);
  each step's chips as the desk draws them (vamsa.html verdict); the citations' verses as the desk shows them, two at
  most, only of texts whose words may be shown; the names marked without any HTML from the server.
- src/pages/corpus/CorpusGenealogies.tsx: /corpus/genealogies, the three indexes with their counts and credits, a
  search by head word (?q=, ?source=), the longest lines of each index, each opening on its eldest.
- src/pages/corpus/CorpusGenealogy.tsx: /corpus/genealogies/:source/:entry (?via= a parent): the line as the desk draws
  it, the generations numbered from the person; each rung with its spouses, its other parents ("line through" for one
  with an entry) and its siblings, a name given without an entry in several places once with its count; between the
  rungs each step's chips; the chosen step's statements with the entry's words and references, the GRETIL verse where
  both names stand (a long passage cut around the names until opened), the epics' verses counted, our own passages as
  links into the reader (?at=), our names as links to their pages; the children and grandchildren; the credits.
- src/components/corpus/IndexCredits.tsx, src/components/corpus/InTheIndexes.tsx: new; the second on
  /corpus/names/:canonical ("In the indexes": the persons tied to the name, each a link to its line, and what the
  indexes state of it in the desk's groups, the family first), drawn only when there is something to show.
- src/App.tsx: the two routes. src/components/corpus/CorpusNav.tsx: the tab "Genealogies" (Library no longer claims
  /corpus/genealogies). src/components/navigation/CorpusMenu.tsx: the same in the Corpus menu.
  src/pages/corpus/CorpusNames.tsx: the section. src/__tests__/index-site.test.tsx: new.
- Until C21 is pasted both pages say so and the names page is as before; before the desk's first sync the
  genealogies page says nothing has been sent.

### AQ.2 - Not done, named
- Raychaudhuri's claims (the desk's "R agrees") are not on the site: their mirror is B2.
- The Professor (the desk's "Ask the Professor about this step") stays on the desk: it is metered there.
- A line follows the desk's rule (the father's line before the mother's, then the better attested, then the longer),
  so it can join layers the texts keep apart (Aditi, Visnu, Brahma, Marici, Kasyapa, Indra, Arjuna in Soerensen's
  index); each such step says what it rests on, and many rest on the index alone.

### Invariants added (Phase AQ)
66. A step of a genealogy is shown with what it rests on, and only that: the index's own words and references (the
    Cologne digitizations, credited, with their licence's notice, CC BY-NC-SA 3.0), the Sanskrit of GRETIL's texts
    only (credited; the Mahabharata e-text's verses are counted and referred to, never quoted), our own passages only
    in the texts the mirror carries; the caution that a verse where both names stand does not by itself prove the
    relation is on both pages of the genealogies.

## Phase AR - The historian's view beside the genealogies, and a search in the scholarly English (B2_SITE_2026_10_28, X1C_SITE_2026_10_28, 2026-10-28)

Asked on 28 Oct: "B2 (Raychaudhuri's view of each step), then searching the scholarly English (X1c)", and "i dont see
the inter relationships and the sizeable context ... using our own substantial sanskrit corpus, on the srangam site".
The desk weighs every kinship of the three indexes against Hemchandra Raychaudhuri's Political History of Ancient India
(1923; public domain: the author died in 1957), read from its scan page by page, each claim checked against the
page's own words (scholar_claims.py, kin_index.py). None of it was on the site; nor could the scholarly English be
searched there. Both now are, behind the readers' gate, from the mirror's own rows.

### AR.1 - What changes
- Database (automaton repo): docs/cloud/C23_index_claims_2026-10-28.sql (after C21): corpus.index_claims (the claims
  of public-domain works whose quotation was found on the page, exact or close; the names tied to ours with one
  candidate only, and how), corpus.index_statements.scholars, corpus.index_steps.scholar; eight of C21's functions
  replaced with the same signatures and the claims added (the tree's `texts` stay GRETIL's; the work comes apart as
  `works`); corpus._index_claim. docs/cloud/C24_scholar_search_2026-10-28.sql (after C22):
  public.corpus_reader_scholar_search(q, k, p_doc) over the live scholarly rows, with a partial GIN index. Checks:
  docs/cloud/C23_checks_2026-10-28.sql. The desk sends the claims with scripts/index_sync.py (scheme i2); before C23
  or before the edge function is deployed again the claims wait and the rest is sent and verified as before.
- supabase/functions/corpus-index/{index.ts, lib.ts}: the table "claims" (FN_VERSION i2). The browser never calls it.
- src/lib/indexSite.ts: the types (ScholarView, Claim, WorkInfo; Statement.scholars, Step.scholar, Tree.works and
  .claims, OfName.claims and .claims_n, Overview.works, each optional); the historian's chip after the texts' chips;
  stepStrength (the best of a step's evidence; how the persons were told apart does not count), lineCounts,
  verdictText, tieLabel (certain: the same name or with its number; probable: a spelling, a variant, a plural),
  claimPage, viewClaims; CLAIMS_CREDIT.
- src/components/corpus/ScholarClaims.tsx: new; a claim with the book's words as the scan reads them, the page as the
  book prints it, the stance, the names tied to ours (certain or probable) and the works it cites (ours linked).
- src/pages/corpus/CorpusGenealogy.tsx: the historian's view in a statement's evidence; a strip over the line, one
  button a step coloured by what it rests on, that chooses the step; the header counts the steps the historian states
  too and otherwise; "In our corpus": our names on the line, how often our texts name the person (C6), the names named
  with it (C20, said not to be a kinship), what the historians say of it (C23), by the same query keys as the name's
  page; the credits name the work apart from GRETIL's texts.
- src/pages/corpus/CorpusGenealogies.tsx: "The historians' view", the work with its count; the credits.
- src/components/corpus/InTheIndexes.tsx: "What the historians say" on /corpus/names/:canonical, eight claims and the
  count, drawn also for a name that no person of the indexes carries. src/components/corpus/IndexCredits.tsx: works.
- src/lib/scholarSite.ts: searchScholar (2 to 200 characters, at most 50 verses; the English's own marks taken out of
  the snippet; before C24 it says so). src/components/corpus/ScholarSearch.tsx: new; the search and its hits, each
  with two ways to the verse (beside the Sanskrit, the text as prose). src/pages/corpus/CorpusHome.tsx: a third way,
  "In the scholarly English". src/pages/corpus/CorpusScholarly.tsx: the search, over every text or one.
- src/__tests__/b2-site.test.tsx: new. index-site.test.tsx and scholar-site.test.tsx pass unchanged.

### AR.2 - Not done, named
- Only public-domain works are sent (Raychaudhuri, 1923). The copyrighted scholars stay on the desk.
- A claim whose quotation was not found on the page (short 88, none 18 on 28 Oct) is not sent; a name tied to several
  of ours is not tied on the site.
- The genealogy is drawn as a ladder with a strip, not as a graph; the Professor stays on the desk (metered there);
  meaning search over the scholarly English waits for its vectors (E2, which costs money).
- Hayasirsa Pancaratra (in repair) and the Karanagama (withdrawn) are not on the site by the desk's own release states.

### Invariants added (Phase AR)
67. A scholar's view is shown only from a work in the public domain, credited with its edition and rights apart from
    the Sanskrit texts' credit, and only beside the book's own words and page; its verdict is said as what the book
    states ("states it too", "another relation of the two", "the other way round"), never as a proof, and a name of the
    book is linked to ours only when one name of ours was found for it, said to be certain or probable.
68. A search in the scholarly English reads only live verses of live texts, behind the readers' gate, at most 50, and
    its snippet is text with [[ ]] marks, never HTML; before C24 the site says the search is not switched on.

## Phase AS - The last two AI calls off the Lovable AI Gateway (AI_GATEWAY_OFF_2026_11_17, 2026-11-17)

Asked on 17 Nov: "I1: move the two site functions off the Lovable gateway". The project's rule (Phase H.2d,
_shared/ai-provider.ts): every AI call uses the project's own keys, GEMINI_API_KEY first and OPENAI_API_KEY second,
never the Lovable AI Gateway, with one usage ledger (srangam_ai_usage, Phase T.1). On 17 Nov two edge functions still
called https://ai.gateway.lovable.dev with LOVABLE_API_KEY: detect-duplicate-articles (google/gemini-2.5-flash) and
suggest-tag-categories (google/gemini-3-flash-preview). No other file under supabase/functions named the gateway.

### AS.1 - What changes
- supabase/functions/detect-duplicate-articles/index.ts: the AI comparison of two excerpts calls aiExtractCitations
  (ai-provider's generic structured-JSON call: Gemini 2.5 Flash, one retry on 429/5xx, then OpenAI gpt-4o-mini),
  with telemetry function_name 'detect-duplicate-articles', purpose 'duplicate_check'. With neither key it says "AI
  not available" as before; when both keys fail it says "AI API error (Gemini and OpenAI keys)" and the exact, title
  and hash checks decide as before.
- supabase/functions/suggest-tag-categories/index.ts: the same call, purpose 'tag_categories'; the prompt, the
  examples and the response's shape are unchanged. With neither key: "AI service not configured" (500), as before;
  a 429 from the keys says so (429); any other failure "AI categorization failed (Gemini and OpenAI keys)" (500). The
  gateway's 402 ("AI credits exhausted") is gone with the gateway.
- src/__tests__/ai-gateway-off.test.ts: new; fails if any file under supabase/functions names ai.gateway.lovable.dev
  or LOVABLE_API_KEY, or if the two functions stop calling ai-provider with their telemetry.

### AS.2 - Not done, named
- The site runs the new code only once both functions are deployed again (asked of Lovable); until then the deployed
  versions still call the gateway.
- The LOVABLE_API_KEY secret is not removed here; nothing in the repository reads it now.
- Tag suggestions move from Gemini 3 Flash (preview) to Gemini 2.5 Flash; their quality was not compared.

### Invariants added (Phase AS)
69. No edge function calls the Lovable AI Gateway or reads LOVABLE_API_KEY: every AI call goes through
    _shared/ai-provider.ts on the project's own Gemini key first and its OpenAI key second, and is logged in
    srangam_ai_usage; when both keys fail the function says so and calls nothing else.

## Phase AT - The dynasties, one work at a time; a name in plain letters (DYNASTIES_WORKS_2026_11_18, 2026-11-18)

Asked on 17 and 18 Nov: "have we made it easy for the user find geneaologies of kings via well known texts and king /
vansha names ... locally and on srangam", and "surgical changes that dont kill it, rather heal it and improve load
times". The desk now reads the genealogies of 17 works (vamsa_read.py) and can send all of them by the road the first
three take (index_sync.py --dynasty-works every, VAMSA_SITE_2026_11_18 in the automaton repo). The page asked for every
work's rows at once (loadDynasties(null)): 106 rows, 123 kB in corpus.index_dynasties on 18 Nov; with every work, 517
rows, about four times as much.

### AT.1 - What changes
- src/pages/corpus/CorpusDynasties.tsx: the page asks for the chosen work's rows only (loadDynasties(work), kept 10
  minutes by react-query); the texts' buttons come from WORK_ORDER, so they show before any row; a text whose lines
  have not been sent yet says so ("No dynasty of this text has been sent from the desk yet."); the find box matches
  names typed in plain letters (foldPlain).
- src/lib/indexSite.ts: WORK_ORDER and WORK_TITLE name the 17 works (the three of before first); foldPlain(), the desk's
  rule (vamsa_register.qkey): the nasals an n, the visarga dropped, sh, ch, double vowels and ri set aside on both
  sides. For finding only; nothing is joined by it.
- src/__tests__/dynasties.test.tsx: the first call asks for vip4; "nothing sent" is said of the text. New:
  src/__tests__/dynasties-works.test.tsx.

### AT.2 - Not done, named
- A way in by vamsa (Suryavamsa, Candravamsa) across the works waits for the desk to tag each line with its dynasty.
- The page stays behind the readers' gate (corpus_reader_allowed); who may read is unchanged.
- The 14 other works appear on the site only after the desk sends them (index_sync.py --dynasty-works every --apply).

### Invariants added (Phase AT)
70. The Dynasties page asks the database for one work's lines at a time, never for every work's at once; a name typed
    in plain letters finds its IAST form there, and that rule finds, it never joins two persons.

## Phase AU - The way in by vamsa: the Suryavamsa and the Candravamsa across the texts (VAMSA_WAYIN_2026_11_18, 2026-11-18)

Asked on 17 and 18 Nov: "have we made it easy for the user find geneaologies of kings via well known texts and king /
vansha names . surya and chandravanshas", and on 18 Nov, night, that "the geneaologies work should carry tool tips and
reference to dishitar, raychaudhary, bc law". Measured that night: of the 500 lines on the Dynasties page only 65 hold a
founder of the solar or the lunar line, because each line is one father's longest line in one text; the desk's G6c
(vamsa_align.py in the automaton repo) sets the same dynasty side by side across the texts from its founder (10
dynasties, 174 generations, 725 names of 17 texts). That is the way in, sent by index_sync.py into corpus.index_vamsas
(docs/cloud/C29_index_vamsas_2026-11-18.sql in the automaton repo).

### AU.1 - What changes
- src/pages/corpus/CorpusVamsas.tsx (new), at /corpus/genealogies/vamsas (src/App.tsx, lazy): the Suryavamsa (the solar
  line, the Videhas) and the Candravamsa (Pururavas's line and its branches), each dynasty with its founder, the texts
  that tell it and how they agree; the list comes without the generations (corpus_reader_index_vamsas(NULL)), a
  dynasty's generations when it is opened (corpus_reader_index_vamsas(key)), kept 10 minutes. Each text's name for a
  king opens that text's line on the Dynasties page; a hover shows its verse and words; each generation shows
  Dikshitar's person in the Purana Index (a link to the person's page) and Raychaudhuri's claims the site carries
  already (C23): on the name (a link to the name's page) and on the two of a step. A king found by a plain spelling.
- src/pages/corpus/CorpusDynasties.tsx: ?work=&line= opens that text and that line; a link to the vamsa page.
- src/pages/corpus/CorpusGenealogies.tsx: a link to the vamsa page; the Dynasties link says seventeen texts.
- src/lib/indexSite.ts: VAMSAS, the types, loadVamsas(), GEN_STATUS, dynastyLineHref(), the guide and the credit.
- supabase/functions/corpus-index/lib.ts: the table vamsas (deploy corpus-index again after C29 is pasted).
- src/__tests__/vamsas.test.tsx: new.

### AU.2 - Not done, named
- B. C. Law's Ancient Indian Tribes is in copyright in India to the end of 2029: it is read on the desk only; what we
  find with it beside these lines comes later as our own findings, each cited (the automaton's R1).
- Raychaudhuri's Political History begins with Parikshit: of 174 generations he names 21 by their name and one step by
  both its persons; a name he uses may be another person of that name, and the page says so.
- The per-text Dynasties page shows no scholar beside a step yet (only the Purana Index's word, as before).
- Who may read is unchanged: the readers' gate (corpus_reader_allowed).

### Invariants added (Phase AU)
71. The vamsa page asks the database for the dynasties without their generations, and for one dynasty's generations only
    when it is opened; a generation shows a scholar's claim only when the site carries that claim already, and no
    claim of a work in copyright is ever on it.

## Phase AV - The desk and the site at a glance, for the super admin (ADMIN_STATUS_2026_11_19, 2026-11-19)

Asked on 19 Nov: "alot of the admin dashboard and landing pages need to be reimagined and rewired to reflect present
state of local and online deployment and linkages". Read that day: the admin pages read the articles' tables only
(srangam_articles, tags, cross-references, bibliography, pins); none said what the desk on the PC (the automaton) sends
to this site, when it last did, whether its worker is alive, who may read the working corpus, or which AI keys the
site's functions used, though all of it is in this database. The first step of the rewiring (the automaton's
docs/ADMIN_REWIRE_2026-11-19.md, A1) is one read-only page for the super admin.

### AV.1 - What changes
- src/pages/admin/DeskSite.tsx (new), at /admin/desk-site (src/App.tsx, lazy; the sidebar's "Desk and site", super
  admin only, src/components/admin/AdminLayout.tsx): the desk's worker (last seen, the Corner's queue); the library
  mirror (texts, withdrawn, passages and translations about, the last run); the genealogies sent (each index table's
  rows and when a row last changed); who may read (the setting, since, the readers listed, the roles); the AI calls of
  the last 7 days by provider and model, with a warning when a call went through anything but the own Gemini or OpenAI
  key, or failed. "As of" the time it was read; read again on Refresh or after 10 minutes. A late desk (30 minutes) or
  mirror (3 hours) is said plainly.
- One function, read-only, the super admin only: public.corpus_admin_status() (docs/cloud/C30_admin_status_2026-11-19.sql
  in the automaton repo).
- src/__tests__/desk-site.test.tsx: new.

### AV.2 - Not done, named
- The admin dashboard (/admin) and the sidebar's grouping, the home page's "Start here" and the Library's landing are
  the next steps (A2, A3 of the plan), each its own kit.
- The desk's own figures (the Claude credit, its jobs) stay on the desk; they are not sent to the site.

### Invariants added (Phase AV)
72. The admin's status of the desk and the site reads only: one function, the super admin only, nothing written; it
    says when it was read, and a late desk, a late mirror, a failed AI call or a call not through the own keys is said
    in words, never hidden.

## Phase AW - Our findings on the vamsa page (VAMSA_FINDINGS_SITE_2026_11_19, 2026-11-19)

Asked on 18 and 19 Nov: "the geneaologies work should carry tool tips and reference to dikshitar, raychaudhary, bc law
and any analyses built from iterative , statistical analysis of their works". On 19 Nov the desk (the automaton's R1,
scripts/vamsa_findings.py) read the ten dynasties of the vamsa page with the three scholars' notes; 49 findings were
proposed, each was read against its verses, and a person approved 20 and dropped 29. The approved ones now stand
beside their dynasty.

### AW.1 - What changes
- src/pages/corpus/CorpusVamsas.tsx: a dynasty's summary says how many findings it has; opened, "Our findings" comes
  above its generations: each finding's kind (the sources agree, differ, a link, an open question), the finding in our
  own words, its sources as small chips with their words on hover (the generation, which it points to on the page; the
  verse, which opens its text's line; Dikshitar's entry, which opens the person; Raychaudhuri's claim and page; B. C.
  Law's page only), and how it was made (proposed by a model, checked by machine, approved by a person, with the
  days). Each generation carries an id for a finding to point at.
- src/lib/indexSite.ts: the types, loadVamsaFindings (one read for every dynasty: corpus_reader_index_vamsa_findings,
  docs/cloud/C31_vamsa_findings_2026-11-19.sql in the automaton repo), FINDING_KIND, findingCiteText, findingMade,
  dayOf; the guide's "Our findings".
- src/__tests__/vamsa-findings.test.tsx: new.

### AW.2 - Not done, named
- Findings are proposed and approved on the desk only; the site never writes them.
- The 29 dropped findings and their reasons stay on the desk (exports/vamsa_findings.md is not in git: it names Law's
  claims).

### Invariants added (Phase AW)
73. A finding reaches the vamsa page only when a person approved it on the desk; it is shown in our own words with its
    sources, and B. C. Law (in copyright) is cited by his page alone, never his words. Until C31 is pasted the page
    shows nothing new and nothing else changes.

## Phase AX - The desk and the site: the genealogies every 2 hours, our findings counted (ADMIN_STATUS_C30C_2026_12_11, 2026-12-11)

Read on 11 Dec ("do all dashboards reflect present state"): /admin/desk-site said the genealogies are "Sent every
night", though the desk's index task sends them every 2 hours, and it did not count our findings on the vamsa page
(Phase AW), though the database holds them (corpus.index_vamsas.findings, C31).

### AX.1 - What changes
- src/pages/admin/DeskSite.tsx: the genealogies' card says "Sent every 2 hours by the desk's index task"; under its
  table, "Our findings": how many a person approved, in how many dynasties, their citations, when a row holding them
  last changed, and the count by dynasty, with a link to the vamsa page. Until C30c is pasted the answer has no
  findings and the card says they are not counted here yet; nothing else changes.
- public.corpus_admin_status() (docs/cloud/C30c_admin_status_findings_2026-12-11.sql in the automaton repo): C30b's
  function as it was (the super admin only, each table read by name, no command built at run time, the same grants),
  scheme admin-status.3, and the key "findings".
- src/__tests__/desk-site.test.tsx: the wording, the count, none yet, not counted yet.

### AX.2 - Not done, named
- The findings' text and sources stay on the vamsa page; the admin page counts them only.

### Invariants added (Phase AX)
74. The admin's status says how often the desk sends what it sends (every 2 hours for the genealogies) and counts our
    approved findings from the database, by name and read-only; what it cannot count yet it says in words.

## Phase AY - An e-text witness and its credit (WITNESS_RELEASE_2026_12_11, 2026-12-11)

Decided on 11 Dec: an e-text witness (a text code <scan>__w_<site>, for GRETIL's e-texts under CC BY-NC-SA 4.0) may
be released to the working corpus on its English, and the site must then say whose e-text it is and under what
licence. The desk sends such a witness only when the site can show its credit (the automaton's C32).

### AY.1 - What changes
- src/lib/textCredit.ts (new): the credit's type, isWitnessCode, creditsByDoc; src/components/corpus/TextCredit.tsx
  (new): the "GRETIL e-text" badge and the credit line (the source, the licence, a link).
- src/lib/corpusMirror.ts: loadMirrorCredits (corpus_reader_credits, docs/cloud/C32_WITNESS_CREDIT.sql in the
  automaton repo); the pages read credits only through it.
- src/pages/corpus/CorpusDoc.tsx and CorpusProse.tsx: a witness shows its credit line, asked once a text; the reader's
  note says "the Sanskrit as the e-text gives it" for a witness. src/components/corpus/LibraryShelves.tsx: the badge
  on a witness's shelf entry.
- src/__tests__/text-credit.test.tsx: new.
- Until C32 is pasted the credit call fails and every page shows what it showed before.

### AY.2 - Not done, named
- The offline app answers credits from its own store (the automaton's docs/FRONTEND_ONE_2026-12-11.md), later.

### Invariants added (Phase AY)
75. A text taken from another's e-text names its source and licence wherever it is read; until the credit can be read
    nothing new is shown and nothing else changes.

## Phase AZ - The Corpus menu for everyone, marked (SITE_CORPUS_MENU_2026_12_12, 2026-12-12)

Asked on 12 Dec: "should the Corpus menu (scholarly English, list of texts) show to everyone, not only signed-in
readers? - ok". The header's Corpus menu and the phone's menu sheet section appeared only to an account that may read
the working corpus (invariant 45, Phase AD), while the header's Editions link and the home page's "Start here" doors
(HOME_HEAL_2026_11_14, src/components/home/CorpusStartSection.tsx) were already shown to everyone, the doors marked
"Open to all" or "For invited readers". The Sitemap page listed neither /editions nor /corpus/scholarly. Who may read
the corpus is the database's (corpus_reader_allowed(), C5 and C7; anon is refused in every mode): the menus never
decided it (invariant 44).

### AZ.1 - What changes
- src/components/navigation/CorpusMenu.tsx: a link may be `open` (the published texts and the scholarly editions);
  AccessMark is the "Start here" doors' mark, the same words and colours. The menu marks its links when told to
  (`marked`) and, signed out, says after its links "The pages for invited readers open once you sign in with an
  invitation", with a link to /auth counted as nav_click like the links (`signIn`); the first link is still the first
  in the focus order. The phone's sheet section marks its links the same way.
- src/components/navigation/HeaderNav.tsx: the Corpus menu and the sheet's corpus section for everyone; marked once it
  is known that the account may not read the corpus (signed out, or signed in and refused by corpus_reader_allowed());
  unmarked, as before, for a reader and while the roles are still being read. The phone's bottom-bar "Corpus" tab
  stays for readers. No new request: the marks use the answer useCorpusAccess already has (none while signed out; one
  question, kept ten minutes, for a signed-in account with no corpus role).
- src/pages/Sitemap.tsx: "Scholarly Editions" (/editions) and "Scholarly English (for invited readers)"
  (/corpus/scholarly) under Academic Resources, after Sanskrit Texts.
- src/__tests__/site-corpus-menu.test.tsx (new, 9 tests). src/__tests__/nav-rbac.test.tsx: a signed-out, not yet
  known, refused or failed account now gets the menu (marked once known; still no Corpus tab, no Admin, and, signed
  out, no question); a reader (the super admin, an allowed account) shows as the Corpus tab and an unmarked menu.
- No page, route, edge function, table, policy or grant changes. Every /corpus page stays inside CorpusGate: signed out
  it shows "The working corpus ... Sign in to read it" (/auth?next=<the page>) and asks the database nothing; signed in
  and not a reader, the page's own CorpusRefused.

### AZ.2 - Not done, named
- The phone's bottom-bar "Corpus" tab stays for readers only (a fifth tab for every phone visitor was not asked).
- src/lib/corpusAccess.ts is unchanged; its header comment's "Signed out: no request, no link" is now true of the tab.
- public/sitemap.xml is unchanged: the working corpus is noindex, and /editions is in it already (Phase AK).

### Invariants added (Phase AZ)
76. The Corpus menu and the menu sheet's corpus section are shown to everyone; to an account that may not read the
    corpus each link is marked "Open to all" or "For invited readers", as the home page marks its doors. This replaces
    the menu and sheet part of invariant 45; the phone's Corpus tab still appears only to readers. The menus still
    never decide who reads (invariant 44).

Phase AZ supersedes, for the menu and the sheet section, the sentence "They do not appear signed out, nor while the
roles are still being read." of Phase AD invariant 45; Phase AD is left as written, and the phone's tab keeps it.

## Phase BA - One search for the whole site: articles, verses, names and terms, folded (SITE_SEARCH_2026_12_18, 2026-12-18)

Asked on 18 Dec (the research guide, Phase 1): "The header search finds articles, verses, names and terms together,
with or without diacritics, in clean snippets." The 18 Dec test: the header search for "Haihaya" found 0 (the Library's
word search 5); "Satisar" found 1 article and missed The Naga Compact, which spells it with the long i. The header
search read articles only, through srangam_search_articles_fulltext, whose search_vector holds the title, dek, theme,
author, slug and tags but not the body; nothing on the site folded diacritics (unaccent and pg_trgm are not installed);
the corpus, the names and the cultural terms were not searched from the header at all.

### BA.1 - What changes
- SQL first: the automaton's docs/cloud/C33_site_search_2026-12-18.sql (blocks 1, 2, 2b, 3). public.srangam_fold(text)
  (NFD, the combining marks U+0300-U+036F removed, lower case; no extension); three pure helpers (srangam_join,
  srangam_search_words, srangam_snippet); public.srangam_search_site(q, k) for everyone (published articles: title,
  dek, theme, tags and the English body; the cultural terms); public.corpus_reader_search_all(q, k) for invited readers
  (live verses: the working English and the IAST; live names and variants, with mentions and texts); four GIN indexes
  over folded text (articles, terms, names in Block 2; verses in Block 2b, used only while the index is valid and
  ready). Words of two letters or more, each a prefix, all required; 22023 for fewer than 2 folded characters or more
  than 200; at most 50 rows of a kind; totals capped at 1000. Ranking: a name or term whose word is exactly the query
  comes before the prefix matches; verses of live texts are ranked over up to 20,000 matches by the Library's stored
  index (where more match, a sample of about 16,000 spread over the corpus by a hash of each verse's key, sized from
  the index's statistics), the best 200 again on the folded text, at most two of a text in the first results. Before
  Block 2b the verses are matched through the Library's own index (diacritics as written). Block 2c analyses
  corpus.passages. EXECUTE on srangam_fold and srangam_join for PUBLIC. C34's rollback comes before C33's.
- src/lib/siteSearch.ts (new): fold(), searchWords(), highlightParts() (text parts, no HTML), the two calls, the links
  (verses /corpus/<doc>?at=<page>.<idx> as atHref makes them; names /corpus/names/<canonical>; terms
  /sources/sanskrit-terminology?q=<term>), mergeArticles() and useSiteSearch() (debounced 250 ms; the corpus call only
  when useCorpusAccess().canRead).
- src/components/navigation/SearchResults.tsx: the header's dropdown in groups, Articles, Verses, Names, Terms (three
  of each) and "See all results"; the articles are the article search's as before, then the folded ones it missed;
  signed out or not a reader, "Verses and names: for invited readers" (with Sign in when signed out) and no corpus
  request. HeaderNav.tsx is unchanged.
- src/pages/Search.tsx: tabs All | Articles | Verses | Names | Terms with counts, the tab in the address (?tab=); the
  article results, the advanced options, the theme filter and the export work as before; the folded articles are added
  after them (with "All Fields" and without Boolean search only), never twice.
- src/pages/sources/SanskritTerminology.tsx: reads ?q= into its existing filter, and reads a term's English as text
  only where it is text (an object, as enrich-cultural-term writes it, or JSON stored as text no longer breaks the
  page). public/config/nav.config.json: the placeholder "Search articles, verses, names, terms".
- A query in Devanagari says so: "The search reads Roman letters (IAST or plain), not Devanagari yet".
- src/__tests__/site-search.test.tsx (new, 18 tests). The automaton's tests/test_c33_site_search_pg_2026_12_18.py
  applies C33 on PostgreSQL 16 and checks the same fold.

### BA.2 - Not done, named
- Ask on the site (Phase 1b); Hindi and Devanagari search (a Devanagari query gets the note above); the scholarly English (en-x-scholar) and the genealogy
  persons are not in this search; the load time of /sources/sanskrit-terminology (Phase 5).
- Article bodies other than English are not searched; an article's body counts for matching, not for its rank (the
  title, dek, theme and tags rank it).
- Where more than 20,000 verses match, the best are chosen within a sample of about 16,000; counts read "1,000+".
- Raw HTML or markdown words in an article's body ("class", "span") match like any other word.
- src/integrations/supabase/types.ts is not regenerated here: the calls go through the untyped rpc, as corpusMirror.ts.

### Invariants added (Phase BA)
77. The site's search folds diacritics one way on both sides: public.srangam_fold() in the database and fold() in
    src/lib/siteSearch.ts give the same result, and site-search.test.tsx and the automaton's
    test_c33_site_search_pg_2026_12_18.py check the same words. Changing one means changing both and rebuilding the
    four C33 indexes.
78. The corpus side of the site's search (corpus_reader_search_all) is asked only when useCorpusAccess() says the
    account may read the corpus; signed out it is never asked; the database refuses anyone else (corpus._reader_gate(),
    EXECUTE for authenticated only). The search never decides who reads (invariant 44).
79. Search snippets are plain text from the database and are marked on the client as text parts; no search result is
    rendered as HTML.
80. srangam_search_site returns published articles only (status = 'published', SECURITY DEFINER with search_path '')
    and is kept public on purpose, like srangam_search_articles_fulltext; S3's check L4 now lists it as well.
81. public.srangam_fold and public.srangam_join keep EXECUTE for PUBLIC (C33 grants it): the C33 indexes evaluate
    them on every write to public.srangam_articles, public.srangam_cultural_terms, corpus.passages and
    corpus.entities, and a revoke makes those writes fail with "permission denied for function srangam_fold".
