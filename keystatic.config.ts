import { config, collection, singleton, fields } from '@keystatic/core';
import {
  LOCALE_OPTIONS,
  MARKET_OPTIONS,
  CATEGORY_OPTIONS,
  STATUS_OPTIONS,
} from './src/content/_shared';

// ---------------------------------------------------------------------------
// Storage — this is what makes every edit a git commit.
//
//   local  (default): Keystatic writes the content files to disk; the Astro
//           dev server / HQ app commits them. Works offline, no GitHub App.
//   github (hosted HQ editor): Keystatic commits straight to the site's repo
//           via the GitHub API. Set per managed site:
//             KEYSTATIC_STORAGE=github
//             KEYSTATIC_GITHUB_REPO=<owner>/<repo>
//           (OAuth creds are read from KEYSTATIC_GITHUB_CLIENT_ID /
//            _CLIENT_SECRET / KEYSTATIC_SECRET by the API route.)
// ---------------------------------------------------------------------------
const githubRepo = process.env.KEYSTATIC_GITHUB_REPO as `${string}/${string}` | undefined;

const storage =
  process.env.KEYSTATIC_STORAGE === 'github' && githubRepo
    ? ({ kind: 'github', repo: githubRepo } as const)
    : ({ kind: 'local' } as const);

export default config({
  storage,
  ui: {
    brand: { name: 'Website HQ' },
    navigation: {
      Content: ['pages', 'posts'],
      People: ['authors'],
      Configuration: ['settings'],
    },
  },
  collections: {
    pages: collection({
      label: 'Pages',
      path: 'src/content/pages/*',
      slugField: 'title',
      format: { contentField: 'content' },
      entryLayout: 'content',
      columns: ['title', 'status'],
      schema: {
        title: fields.slug({
          name: { label: 'Title', validation: { isRequired: true } },
        }),
        status: fields.select({
          label: 'Status',
          options: STATUS_OPTIONS,
          defaultValue: 'draft',
        }),
        languages: fields.multiselect({
          label: 'Languages',
          options: LOCALE_OPTIONS,
          defaultValue: ['en'],
        }),
        publishedAt: fields.date({ label: 'Published at' }),
        seo: fields.object(
          {
            title: fields.text({ label: 'SEO title' }),
            description: fields.text({ label: 'SEO description', multiline: true }),
          },
          { label: 'SEO' },
        ),
        content: fields.mdx({ label: 'Body' }),
      },
    }),

    posts: collection({
      label: 'Posts',
      path: 'src/content/posts/*',
      slugField: 'title',
      format: { contentField: 'content' },
      entryLayout: 'content',
      columns: ['title', 'category', 'status'],
      schema: {
        title: fields.slug({
          name: { label: 'Title', validation: { isRequired: true } },
        }),
        category: fields.select({
          label: 'Category',
          options: CATEGORY_OPTIONS,
          defaultValue: 'guides',
        }),
        language: fields.select({
          label: 'Language',
          options: LOCALE_OPTIONS,
          defaultValue: 'en',
        }),
        author: fields.relationship({
          label: 'Author',
          collection: 'authors',
        }),
        status: fields.select({
          label: 'Status',
          options: STATUS_OPTIONS,
          defaultValue: 'draft',
        }),
        publishedAt: fields.date({ label: 'Published at' }),
        excerpt: fields.text({ label: 'Excerpt', multiline: true }),
        coverImage: fields.image({
          label: 'Cover image',
          directory: 'src/assets/images/posts',
          publicPath: '/src/assets/images/posts/',
        }),
        content: fields.mdx({ label: 'Body' }),
      },
    }),

    authors: collection({
      label: 'Authors',
      path: 'src/content/authors/*',
      slugField: 'name',
      format: { data: 'yaml' },
      columns: ['name', 'role'],
      schema: {
        name: fields.slug({
          name: { label: 'Name', validation: { isRequired: true } },
        }),
        role: fields.text({ label: 'Role' }),
        avatar: fields.image({
          label: 'Avatar',
          directory: 'src/assets/images/authors',
          publicPath: '/src/assets/images/authors/',
        }),
        bio: fields.text({ label: 'Bio', multiline: true }),
      },
    }),
  },

  singletons: {
    settings: singleton({
      label: 'Site settings',
      path: 'src/content/settings',
      // JSON so the Astro side can import the flat singleton object directly.
      format: { data: 'json' },
      schema: {
        siteName: fields.text({ label: 'Site name' }),
        domain: fields.text({ label: 'Domain', description: 'e.g. example.com' }),
        defaultMarket: fields.select({
          label: 'Default market',
          options: MARKET_OPTIONS,
          defaultValue: 'uk',
        }),
        logo: fields.image({
          label: 'Logo',
          directory: 'src/assets/images/brand',
          publicPath: '/src/assets/images/brand/',
        }),
        brandColor: fields.text({
          label: 'Brand color',
          description: 'Hex, e.g. #111111 (Astryx near-black primary)',
        }),
        contact: fields.object(
          {
            email: fields.text({ label: 'Email' }),
            phone: fields.text({ label: 'Phone' }),
          },
          { label: 'Contact' },
        ),
      },
    }),
  },
});
