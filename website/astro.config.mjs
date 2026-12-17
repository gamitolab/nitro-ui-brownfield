import { defineConfig } from 'astro/config';
import starlight from '@astrojs/starlight';
import { DEFAULT_SITE_URL } from './src/data/site.ts';

// Public address of the site. Used for canonical links, the sitemap and the absolute URL of the
// social card. The default lives in src/data/site.ts; set SITE_URL when building for another address.
const site = (process.env.SITE_URL || DEFAULT_SITE_URL).replace(/\/+$/, '');
const socialCard = `${site}/social-card.png`;
const socialAlt = 'Nitro UI Brownfield: React screens inside the native app you already have.';

export default defineConfig({
  site,
  integrations: [
    starlight({
      title: 'Nitro UI Brownfield',
      description: 'React screens inside the native app you already have.',
      logo: { src: './src/assets/mark.svg', alt: '' },
      customCss: ['./src/styles/theme.css'],
      components: {
        Banner: './src/components/overrides/Banner.astro',
        Header: './src/components/overrides/Header.astro',
        Hero: './src/components/overrides/Hero.astro',
        MobileMenuFooter: './src/components/overrides/MobileMenuFooter.astro',
        MobileMenuToggle: './src/components/overrides/MobileMenuToggle.astro',
        MobileTableOfContents: './src/components/overrides/MobileTableOfContents.astro',
        PageTitle: './src/components/overrides/PageTitle.astro',
        Search: './src/components/overrides/Search.astro',
        Sidebar: './src/components/overrides/Sidebar.astro',
        TableOfContents: './src/components/overrides/TableOfContents.astro',
      },
      head: [
        { tag: 'meta', attrs: { property: 'og:image', content: socialCard } },
        { tag: 'meta', attrs: { property: 'og:image:width', content: '1200' } },
        { tag: 'meta', attrs: { property: 'og:image:height', content: '630' } },
        { tag: 'meta', attrs: { property: 'og:image:alt', content: socialAlt } },
        { tag: 'meta', attrs: { name: 'twitter:image', content: socialCard } },
        { tag: 'meta', attrs: { name: 'twitter:image:alt', content: socialAlt } },
        { tag: 'meta', attrs: { name: 'theme-color', content: '#f6f7f9', media: '(prefers-color-scheme: light)' } },
        { tag: 'meta', attrs: { name: 'theme-color', content: '#12161d', media: '(prefers-color-scheme: dark)' } },
        { tag: 'link', attrs: { rel: 'preconnect', href: 'https://fonts.googleapis.com' } },
        {
          tag: 'link',
          attrs: {
            rel: 'stylesheet',
            href: 'https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600&family=JetBrains+Mono:wght@400;500&family=Space+Grotesk:wght@500;600;700&display=swap',
          },
        },
      ],
      expressiveCode: {
        themes: ['github-light', 'github-dark'],
        styleOverrides: {
          borderRadius: '10px',
          borderWidth: '1.5px',
          borderColor: 'var(--nuib-ink)',
          frames: { frameBoxShadowCssValue: '4px 4px 0 var(--nuib-ink)' },
        },
      },
      sidebar: [
        {
          label: 'Start',
          items: [
            { label: 'Introduction', slug: 'start/introduction' },
            { label: 'How it fits with Nitro UI', slug: 'start/nitro-ui' },
            { label: 'Requirements', slug: 'start/requirements' },
            { label: 'Install', slug: 'start/install' },
            { label: 'Examples', slug: 'start/examples' },
            { label: 'Known limits', slug: 'start/known-limits' },
            { label: 'Patches', slug: 'start/patches' },
          ],
        },
        {
          label: 'Native app',
          items: [
            { label: 'Quickstart', slug: 'native/quickstart' },
            { label: 'Surfaces in your app', slug: 'native/surfaces' },
            { label: 'SwiftUI and Compose', slug: 'native/swiftui-compose', badge: { text: 'Coming soon', variant: 'note' } },
            { label: 'Restore, debug and crashes', slug: 'native/operate' },
          ],
        },
        {
          label: 'React surfaces',
          items: [
            { label: 'Your first surface', slug: 'react/first-surface' },
            { label: 'Run and develop', slug: 'react/develop' },
            { label: 'Check the contract', slug: 'react/check' },
            { label: 'Package and publish', slug: 'react/publish' },
          ],
        },
        {
          label: 'Learn',
          items: [
            { label: 'The life of a surface', slug: 'learn/surface-lifecycle' },
            { label: 'Boot in stages', slug: 'learn/boot-stages' },
            { label: 'From project to dependency', slug: 'learn/delivery' },
            { label: 'A call in each direction', slug: 'learn/calls' },
          ],
        },
        {
          label: 'Communication',
          items: [
            { label: 'Contracts: overview', slug: 'communication/overview' },
            { label: 'Write a contract', slug: 'communication/writing' },
            { label: 'Generate the code', slug: 'communication/generate' },
            { label: 'The native side', slug: 'communication/native' },
            { label: 'The React side', slug: 'communication/react' },
            { label: 'Who answers a call', slug: 'communication/resolution' },
          ],
        },
        {
          label: 'Reference',
          items: [
            { label: 'Native API: facade, runtime, hosts', slug: 'reference/native-api' },
            { label: 'Native API: types', slug: 'reference/native-types' },
            { label: 'CLI: dev and check', slug: 'reference/cli-dev-check' },
            { label: 'CLI: package, publish, link', slug: 'reference/cli-release' },
            { label: 'CLI: configuration and manifest', slug: 'reference/cli-config' },
          ],
        },
        { label: 'Troubleshooting', slug: 'troubleshooting' },
      ],
    }),
  ],
});
