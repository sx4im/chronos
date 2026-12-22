import { defineConfig, type HeadConfig } from "vitepress";

const REPO = "https://github.com/sx4im/chronos";
const SITE = "https://docs-site-chronos.vercel.app";
const description =
  "Deterministic simulation testing for Node.js and TypeScript. Reproduce race conditions and debug network failures with Vitest and Chronos.";

export default defineConfig({
  lang: "en-US",
  title: "Chronos",
  description,
  cleanUrls: true,
  lastUpdated: true,
  useWebFonts: false,
  markdown: {
    theme: { light: "github-light-high-contrast", dark: "github-dark" },
  },
  sitemap: { hostname: SITE },
  head: [
    [
      "meta",
      {
        name: "theme-color",
        media: "(prefers-color-scheme: light)",
        content: "#fcfcfb",
      },
    ],
    [
      "meta",
      {
        name: "theme-color",
        media: "(prefers-color-scheme: dark)",
        content: "#171816",
      },
    ],
    ["link", { rel: "icon", href: "/logo.svg", type: "image/svg+xml" }],
  ],
  transformHtml(html) {
    // The default theme sets its switch title only after hydration. Keep
    // the switch name stable and the search shortcut out of its label.
    return html
      .replaceAll(
        'class="VPSwitch VPSwitchAppearance"',
        'class="VPSwitch VPSwitchAppearance" aria-label="Dark mode"',
      )
      .replace(
        'class="DocSearch DocSearch-Button" aria-label="Search"',
        'class="DocSearch DocSearch-Button" aria-keyshortcuts="Control+k Meta+k"',
      )
      .replace(
        'class="DocSearch-Button-Keys"',
        'class="DocSearch-Button-Keys" aria-hidden="true"',
      );
  },
  transformHead({ pageData, assets }): HeadConfig[] {
    if (pageData.isNotFound || pageData.relativePath === "404.md") {
      return [["meta", { name: "robots", content: "noindex" }]];
    }
    const path = pageData.relativePath
      .replace(/(^|\/)index\.md$/, "$1")
      .replace(/\.md$/, "");
    const url = SITE + "/" + path;
    const title = pageData.title + " | Chronos";
    const summary = pageData.description || description;
    const image = SITE + "/social.png";
    const fonts = assets
      .filter((asset) =>
        /(?:public-sans|newsreader)-latin-wght-normal\.[^.]+\.woff2$/.test(
          asset,
        ),
      )
      .map((asset): HeadConfig => [
        "link",
        {
          rel: "preload",
          href: "/" + asset.replace(/^\//, ""),
          as: "font",
          type: "font/woff2",
          crossorigin: "",
        },
      ]);
    const metadata = {
      "@context": "https://schema.org",
      "@type":
        path === "inspector/"
          ? "WebApplication"
          : path
            ? "TechArticle"
            : "SoftwareSourceCode",
      name: path ? pageData.title : "Chronos",
      description: summary,
      url,
      image,
      author: {
        "@type": "Person",
        name: "Saim Shafique",
        url: "https://github.com/sx4im",
      },
      ...(path
        ? { headline: pageData.title }
        : {
            codeRepository: REPO,
            programmingLanguage: ["TypeScript", "JavaScript"],
            runtimePlatform: "Node.js",
            license: REPO + "/blob/main/LICENSE",
          }),
    };
    return [
      ...fonts,
      ["link", { rel: "canonical", href: url }],
      ["meta", { property: "og:type", content: path ? "article" : "website" }],
      ["meta", { property: "og:site_name", content: "Chronos" }],
      ["meta", { property: "og:title", content: title }],
      ["meta", { property: "og:url", content: url }],
      ["meta", { property: "og:description", content: summary }],
      ["meta", { property: "og:image", content: image }],
      [
        "meta",
        {
          property: "og:image:alt",
          content: "Chronos replay of a duplicate order at seed 42",
        },
      ],
      ["meta", { name: "twitter:card", content: "summary_large_image" }],
      [
        "script",
        { type: "application/ld+json" },
        JSON.stringify(metadata).replace(/</g, "\\u003c"),
      ],
    ];
  },
  themeConfig: {
    siteTitle: "Chronos",
    logo: { src: "/logo.svg", alt: "" },
    nav: [
      { text: "Guide", link: "/guide/quickstart", activeMatch: "/guide/" },
      {
        text: "Concepts",
        link: "/concepts/determinism",
        activeMatch: "/concepts/",
      },
      { text: "API", link: "/api/", activeMatch: "/api/" },
      { text: "Examples", link: "/examples", activeMatch: "/examples" },
      { text: "Inspector", link: "/inspector/" },
    ],
    sidebar: [
      {
        text: "Getting started",
        items: [
          { text: "Quickstart", link: "/guide/quickstart" },
          { text: "Dependency injection", link: "/guide/di" },
          { text: "Replay and failure capsules", link: "/guide/replay" },
          { text: "CLI reference", link: "/guide/cli" },
          { text: "MCP and agent skill", link: "/guide/agents" },
        ],
      },
      {
        text: "Concepts",
        items: [
          { text: "Determinism", link: "/concepts/determinism" },
          { text: "Virtual time and scheduling", link: "/concepts/scheduler" },
          { text: "Network faults and chaos", link: "/concepts/network" },
        ],
      },
      {
        text: "Reference",
        items: [
          { text: "API reference", link: "/api/" },
          { text: "Examples", link: "/examples" },
        ],
      },
    ].map((group) => ({
      ...group,
      items: group.items.map((item) => ({ ...item, docFooterText: "" })),
    })),
    socialLinks: [{ icon: "github", link: REPO }],
    docFooter: {
      prev: '<span class="vpi-arrow-left" aria-hidden="true"></span>Previous',
      next: 'Next<span class="vpi-arrow-right" aria-hidden="true"></span>',
    },
    footer: {
      message:
        'Released under the <a href="' +
        REPO +
        '/blob/main/LICENSE">MIT License</a>.',
      copyright: "Copyright © Saim Shafique",
    },
    search: { provider: "local" },
    editLink: {
      pattern: REPO + "/edit/main/docs-site/:path",
      text: "Edit this page on GitHub",
    },
  },
});
