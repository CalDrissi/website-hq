// Single source of truth for the per-site content model.
// Consumed by both keystatic.config.ts (the CMS editor schema) and
// src/content.config.ts (the Astro Content Layer schema) so the two never drift.
//
// Values are derived from the Website HQ site mockups (Astryx Neutral):
//   nimbalyst-local/mockups/site-{pages,posts,settings}.mockup.html

export type Option = { readonly label: string; readonly value: string };

/** Locales a page/post can be authored in (mockup "Languages" column). */
export const LOCALES = [
  { value: 'en', label: 'English (UK)' },
  { value: 'fr', label: 'Français' },
  { value: 'de', label: 'Deutsch' },
  { value: 'nl', label: 'Nederlands' },
] as const satisfies readonly Option[];

/** Markets a site can target (mockup "Default market" select). */
export const MARKETS = [
  { value: 'uk', label: 'United Kingdom · EN · £', locale: 'en', currency: 'GBP' },
  { value: 'fr', label: 'France · FR · €', locale: 'fr', currency: 'EUR' },
  { value: 'de', label: 'Germany · DE · €', locale: 'de', currency: 'EUR' },
  { value: 'nl', label: 'Netherlands · NL · €', locale: 'nl', currency: 'EUR' },
] as const;

/** Post categories (mockup post table). */
export const POST_CATEGORIES = [
  { value: 'sports', label: 'Sports' },
  { value: 'setup', label: 'Setup' },
  { value: 'guides', label: 'Guides' },
  { value: 'devices', label: 'Devices' },
] as const satisfies readonly Option[];

/** Editorial status (mockup status badges). */
export const CONTENT_STATUS = [
  { value: 'draft', label: 'Draft' },
  { value: 'scheduled', label: 'Scheduled' },
  { value: 'published', label: 'Published' },
] as const satisfies readonly Option[];

// Keystatic `select`/`multiselect` want plain { label, value } options.
export const LOCALE_OPTIONS: readonly Option[] = LOCALES.map((l) => ({ label: l.label, value: l.value }));
export const MARKET_OPTIONS: readonly Option[] = MARKETS.map((m) => ({ label: m.label, value: m.value }));
export const CATEGORY_OPTIONS: readonly Option[] = POST_CATEGORIES.map((c) => ({ label: c.label, value: c.value }));
export const STATUS_OPTIONS: readonly Option[] = CONTENT_STATUS.map((s) => ({ label: s.label, value: s.value }));

// Value tuples for zod `z.enum(...)` on the Astro side.
export const LOCALE_VALUES = LOCALES.map((l) => l.value) as [string, ...string[]];
export const MARKET_VALUES = MARKETS.map((m) => m.value) as [string, ...string[]];
export const CATEGORY_VALUES = POST_CATEGORIES.map((c) => c.value) as [string, ...string[]];
export const STATUS_VALUES = CONTENT_STATUS.map((s) => s.value) as [string, ...string[]];
