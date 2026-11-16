// Astro Content Layer schema — the READ side of the content layer.
//
// Keystatic (keystatic.config.ts) is the editor that writes these files and
// turns each edit into a git commit; Astro reads the committed files through
// the Content Layer glob/file loaders defined here. The two schemas share one
// source of truth: src/content/_shared.ts.
//
// NOTE: `astro:content` and `astro/loaders` only resolve inside the Astro app
// provided by the `app-infra` agent. Until that scaffold is merged this file is
// the integration contract (it will type-check once dropped into the app).
import { defineCollection, reference, z } from 'astro:content';
import { glob } from 'astro/loaders';
import siteSettings from './content/settings/index.json';
import {
  LOCALE_VALUES,
  MARKET_VALUES,
  CATEGORY_VALUES,
  STATUS_VALUES,
} from './content/_shared';

const seo = z
  .object({
    title: z.string().optional(),
    description: z.string().optional(),
  })
  .default({});

const pages = defineCollection({
  loader: glob({ pattern: '**/*.mdx', base: './src/content/pages' }),
  schema: z.object({
    title: z.string(),
    status: z.enum(STATUS_VALUES).default('draft'),
    languages: z.array(z.enum(LOCALE_VALUES)).default(['en']),
    publishedAt: z.coerce.date().optional(),
    seo,
  }),
});

const posts = defineCollection({
  loader: glob({ pattern: '**/*.mdx', base: './src/content/posts' }),
  schema: ({ image }) =>
    z.object({
      title: z.string(),
      category: z.enum(CATEGORY_VALUES).default('guides'),
      language: z.enum(LOCALE_VALUES).default('en'),
      author: reference('authors').optional(),
      status: z.enum(STATUS_VALUES).default('draft'),
      publishedAt: z.coerce.date().optional(),
      excerpt: z.string().optional(),
      // Keystatic writes `null` for an unset image, so allow it.
      coverImage: image().optional().nullable(),
    }),
});

const authors = defineCollection({
  loader: glob({ pattern: '**/*.yaml', base: './src/content/authors' }),
  schema: ({ image }) =>
    z.object({
      name: z.string(),
      role: z.string().optional(),
      avatar: image().optional().nullable(),
      bio: z.string().optional(),
    }),
});

// Site settings is a singleton (one flat object), so it uses an inline loader
// that yields a single `site` entry rather than a glob/file collection.
const settings = defineCollection({
  loader: async () => [{ id: 'site', ...siteSettings }],
  schema: z.object({
    siteName: z.string().optional(),
    domain: z.string().optional(),
    defaultMarket: z.enum(MARKET_VALUES).default('uk'),
    logo: z.string().optional().nullable(),
    brandColor: z.string().optional(),
    contact: z
      .object({ email: z.string().optional(), phone: z.string().optional() })
      .default({}),
  }),
});

export const collections = { pages, posts, authors, settings };
