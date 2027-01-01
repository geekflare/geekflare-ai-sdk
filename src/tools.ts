import { type Tool, tool } from "ai";
import { z } from "zod";

import { callGeekflare, DEFAULT_TIMEOUT_MS, type GeekflareClientOptions, normalizeUrl, requestGeekflare } from "./client";

export const WEBSITE_CHECKS = {
  site_status: "up",
  dns_records: "dnsrecord",
  dnssec: "dnssec",
  tls_scan: "tlsscan",
  redirect_check: "redirectcheck",
  broken_links: "brokenlink",
  load_time: "loadtime",
  mixed_content: "mixedcontent",
  lighthouse: "lighthouse",
} as const;

export type WebsiteCheck = keyof typeof WEBSITE_CHECKS;

/**
 * A Geekflare tool. Typed with the installed `ai` version's own `Tool`, so the published types work with AI SDK 5, 6, and 7.
 * Without this, the build would inline the `Tool` shape of the version we compile against.
 */
export type GeekflareTool<INPUT> = Tool<INPUT, Record<string, unknown>> & {
  execute: NonNullable<Tool<INPUT, Record<string, unknown>>["execute"]>;
};

const defineTool = <INPUT>(definition: {
  description: string;
  inputSchema: z.ZodType<INPUT>;
  execute: (input: INPUT, options?: { abortSignal?: AbortSignal }) => Promise<Record<string, unknown>>;
}): GeekflareTool<INPUT> => tool(definition as never) as unknown as GeekflareTool<INPUT>;

export interface GeekflareSearchInput {
  query: string;
  serp?: boolean;
  source?: "web" | "news" | "images";
  limit?: number;
  location?: string;
  city?: string;
  time?: string;
}

export interface GeekflareScrapeInput {
  url: string;
  template?: "product" | "contact";
}

export interface GeekflareScrapeAsyncInput {
  urls: string[];
  template?: "product" | "contact";
}

export interface GeekflareScrapeAsyncStatusInput {
  id: string;
  offset?: number;
  limit?: number;
  includeContent?: boolean;
}

export interface GeekflareScrapeAsyncCancelInput {
  id: string;
}

export interface GeekflareMapInput {
  url: string;
  maxDepth?: number;
  allowPatterns?: string[];
  denyPatterns?: string[];
  maxPages?: number;
}

export type GeekflareCrawlInput = GeekflareMapInput;

export interface GeekflareScreenshotInput {
  url: string;
  fullPage?: boolean;
}

export interface GeekflareWebsiteCheckInput {
  url: string;
  check: WebsiteCheck;
}

const checkNames = Object.keys(WEBSITE_CHECKS) as [WebsiteCheck, ...WebsiteCheck[]];

export interface GeekflareSearchOptions extends GeekflareClientOptions {
  /** Default number of results (1-100). The model can override it per call. */
  limit?: number;
  /** Default country code (ISO alpha-2), e.g. `us`. */
  location?: string;
  /** Default city, e.g. `London,England,United Kingdom`. Takes priority over `location`. */
  city?: string;
  /** Only return results from these domains. */
  includeDomains?: string[];
  /** Exclude results from these domains. */
  excludeDomains?: string[];
}

/**
 * Web, news, or image search with Geekflare. With `serp: true` the tool returns the
 * full Google results page (organic results, AI Overview, People Also Ask).
 */
export const geekflareSearch = (options: GeekflareSearchOptions = {}): GeekflareTool<GeekflareSearchInput> =>
  defineTool({
    description:
      "Search the live web, news, or images and return titles, URLs, and snippets. " +
      "Set serp to true to get the full Google results page (organic results, AI Overview, People Also Ask) " +
      "for a country or city. Use for current information and cite the returned URLs.",
    inputSchema: z.object({
      query: z.string().min(1).describe("The search query."),
      serp: z.boolean().optional().describe("Return the full Google results page."),
      source: z.enum(["web", "news", "images"]).optional().describe("Search source. Defaults to web."),
      limit: z.number().int().min(1).max(100).optional().describe("Number of results, 1-100."),
      location: z.string().optional().describe("Country code (ISO alpha-2) for localized results, e.g. us."),
      city: z.string().optional().describe("City for localized results, e.g. London,England,United Kingdom."),
      time: z.string().optional().describe("Recency filter: any, h, d, w, m, y, or with a count such as d7."),
    }),
    execute: async (input, execOptions) =>
      callGeekflare(
        "search",
        {
          query: input.query,
          serp: input.serp,
          source: input.source,
          limit: input.limit ?? options.limit,
          location: input.location ?? options.location,
          city: input.city ?? options.city,
          time: input.time,
          includeDomains: options.includeDomains,
          excludeDomains: options.excludeDomains,
        },
        options,
        execOptions?.abortSignal,
      ),
  });

export interface GeekflareScrapeOptions extends GeekflareClientOptions {
  /** Default output format. Defaults to `markdown`. */
  format?: "markdown" | "markdown-llm" | "text" | "text-llm" | "html" | "html-llm" | "json";
}

/** Fetch a public web page and return its content as Markdown, text, HTML, or structured JSON. */
export const geekflareScrape = (options: GeekflareScrapeOptions = {}): GeekflareTool<GeekflareScrapeInput> =>
  defineTool({
    description:
      "Fetch a public web page and return its content (Markdown by default). Use template product or contact " +
      "for structured data. Only for publicly accessible pages.",
    inputSchema: z.object({
      url: z.string().min(1).describe("Full URL of the page, or a domain such as example.com."),
      template: z
        .enum(["product", "contact"])
        .optional()
        .describe("Structured extraction: product (price, availability, ratings) or contact (emails, phones, socials)."),
    }),
    execute: async (input, execOptions) =>
      callGeekflare(
        "webscraping",
        {
          url: normalizeUrl(input.url),
          format: [options.format ?? "markdown"],
          template: input.template,
          extractionMode: input.template ? "template" : undefined,
        },
        options,
        execOptions?.abortSignal,
      ),
  });

/** Scrape a list of up to 10,000 URLs as one background job. */
export const geekflareScrapeAsync = (options: GeekflareScrapeOptions = {}): GeekflareTool<GeekflareScrapeAsyncInput> =>
  defineTool({
    description:
      "Scrape a list of up to 10,000 URLs as one background job and return the job id right away. Follow it with " +
      "geekflareScrapeAsyncStatus. Credits are charged for every page. Use geekflareScrape for one page, and " +
      "geekflareCrawl when you don't have the URLs.",
    inputSchema: z.object({
      urls: z.array(z.string().min(1)).min(1).max(10_000).describe("Full URLs of the pages. Duplicates are removed."),
      template: z.enum(["product", "contact"]).optional().describe("Structured extraction for every page."),
    }),
    execute: async (input, execOptions) =>
      callGeekflare(
        "webscraping/async",
        {
          urls: input.urls.map(normalizeUrl),
          format: [options.format ?? "markdown"],
          template: input.template,
          extractionMode: input.template ? "template" : undefined,
        },
        options,
        execOptions?.abortSignal,
      ),
  });

const jobId = z
  .string()
  .regex(/^[\w-]+$/)
  .describe("Job id returned by geekflareScrapeAsync.");

const MAX_CONTENT_RESULTS = 20;

/** Get the progress and results of a `geekflareScrapeAsync` job, with or without the page content. */
export const geekflareScrapeAsyncStatus = (options: GeekflareClientOptions = {}): GeekflareTool<GeekflareScrapeAsyncStatusInput> =>
  defineTool({
    description:
      "Get the status, page counts, credits, and results of a geekflareScrapeAsync job. Free. If the job is queued " +
      "or running, wait a few seconds before checking again. Set includeContent to true to read the pages, and page " +
      "through them with offset.",
    inputSchema: z.object({
      id: jobId,
      offset: z.number().int().min(0).optional().describe("Number of results to skip."),
      limit: z
        .number()
        .int()
        .min(1)
        .optional()
        .describe("Number of results. Defaults to 50, or 20 (the maximum) with includeContent."),
      includeContent: z
        .boolean()
        .optional()
        .describe("Return the scraped content instead of a temporary contentUrl link."),
    }),
    execute: async (input, execOptions): Promise<Record<string, unknown>> => {
      const limit = input.includeContent
        ? Math.min(input.limit ?? MAX_CONTENT_RESULTS, MAX_CONTENT_RESULTS)
        : input.limit;
      const job = await requestGeekflare(
        "GET",
        `webscraping/async/${input.id}`,
        { offset: input.offset, limit },
        options,
        execOptions?.abortSignal,
      );
      if (!input.includeContent || !Array.isArray(job.results)) return job;
      const results = await Promise.all(
        job.results.map((result) => loadContent(result, options.timeoutMs, execOptions?.abortSignal)),
      );
      return { ...job, results };
    },
  });

/** Replace a result's temporary `contentUrl` with its content. The link is signed, so the API key is not sent. */
async function loadContent(
  result: Record<string, unknown>,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  abortSignal?: AbortSignal,
): Promise<Record<string, unknown>> {
  const { contentUrl, ...rest } = result;
  if (typeof contentUrl !== "string") return result;
  try {
    const timeout = AbortSignal.timeout(timeoutMs);
    const response = await fetch(contentUrl, {
      signal: abortSignal ? AbortSignal.any([abortSignal, timeout]) : timeout,
    });
    if (!response.ok) throw new Error(response.statusText);
    const page = (await response.json()) as Record<string, unknown>;
    return { ...rest, data: page.data, aiResult: page.aiResult };
  } catch {
    return { ...result, contentError: "Could not load the content. Use contentUrl." };
  }
}

/** Cancel a `geekflareScrapeAsync` job that has not finished. */
export const geekflareScrapeAsyncCancel = (options: GeekflareClientOptions = {}): GeekflareTool<GeekflareScrapeAsyncCancelInput> =>
  defineTool({
    description:
      "Cancel a geekflareScrapeAsync job that has not finished. Pages already scraped stay available and are charged.",
    inputSchema: z.object({ id: jobId }),
    execute: async (input, execOptions) =>
      callGeekflare(`webscraping/async/${input.id}/cancel`, {}, options, execOptions?.abortSignal),
  });

const siteScope = {
  url: z.string().min(1).describe("Full URL to start from, a domain such as example.com, or a sitemap URL."),
  maxDepth: z.number().int().min(0).optional().describe("Links away from the start URL to go. Defaults to 3."),
  allowPatterns: z.array(z.string()).optional().describe("Only include URLs matching these patterns, e.g. /docs/*."),
  denyPatterns: z.array(z.string()).optional().describe("Skip URLs matching these patterns, e.g. /tag/*."),
};

export interface GeekflareCrawlOptions extends GeekflareClientOptions {
  /** Default number of pages to fetch (1-500). Defaults to 20. The model can override it per call. */
  maxPages?: number;
  /** Output format for each page. Defaults to `markdown`. */
  format?: "markdown" | "html";
  /** Set to `false` for static sites to keep every page at the lower credit rate. */
  renderJS?: boolean;
}

/** Crawl a website from one URL and return the content of its pages. */
export const geekflareCrawl = (options: GeekflareCrawlOptions = {}): GeekflareTool<GeekflareCrawlInput> => {
  const defaultPages = options.maxPages ?? 20;
  return defineTool({
    description:
      "Crawl a website from a start URL and return the content of its pages. Use it to read a site or section when " +
      "you don't have the URLs. Credits are charged for every page, so keep maxPages and allowPatterns tight, and " +
      "run geekflareMap first to see what a crawl would visit.",
    inputSchema: z.object({
      ...siteScope,
      maxPages: z
        .number()
        .int()
        .min(1)
        .max(500)
        .optional()
        .describe(`Most pages to fetch, up to 500. Defaults to ${defaultPages}.`),
    }),
    execute: async (input, execOptions) =>
      callGeekflare(
        "crawl/sync",
        {
          ...input,
          url: normalizeUrl(input.url),
          maxPages: input.maxPages ?? defaultPages,
          format: options.format,
          renderJS: options.renderJS,
        },
        options,
        execOptions?.abortSignal,
      ),
  });
};

/** List every URL on a website with its status code and depth, without page content. */
export const geekflareMap = (options: GeekflareClientOptions = {}): GeekflareTool<GeekflareMapInput> =>
  defineTool({
    description:
      "List the URLs of a website with their HTTP status codes and link depth, without page content. Use it to see a " +
      "site before crawling, find broken pages, or build a URL list. estimatedCredits is the minimum cost of crawling " +
      "the pages found.",
    inputSchema: z.object({
      ...siteScope,
      maxPages: z.number().int().min(1).max(10_000).optional().describe("Most URLs to return. Defaults to 500."),
    }),
    execute: async (input, execOptions) =>
      callGeekflare("map", { ...input, url: normalizeUrl(input.url) }, options, execOptions?.abortSignal),
  });

export interface GeekflareScreenshotOptions extends GeekflareClientOptions {
  /** Device to emulate. Defaults to `desktop`. */
  device?: "desktop" | "mobile";
  /** Image format. Defaults to `png`. */
  type?: "png" | "jpeg" | "webp";
}

/** Capture a screenshot of a web page and return a hosted image URL. */
export const geekflareScreenshot = (options: GeekflareScreenshotOptions = {}): GeekflareTool<GeekflareScreenshotInput> =>
  defineTool({
    description: "Take a screenshot of a web page (viewport or full page) and return a hosted image URL.",
    inputSchema: z.object({
      url: z.string().min(1).describe("Full URL of the page, or a domain such as example.com."),
      fullPage: z.boolean().optional().describe("Capture the whole page instead of the viewport."),
    }),
    execute: async (input, execOptions) =>
      callGeekflare(
        "screenshot",
        {
          url: normalizeUrl(input.url),
          fullPage: input.fullPage,
          device: options.device,
          type: options.type,
        },
        options,
        execOptions?.abortSignal,
      ),
  });

/** Run one website diagnostic: uptime, DNS, DNSSEC, TLS, redirects, broken links, load time, mixed content, Lighthouse. */
export const geekflareWebsiteCheck = (options: GeekflareClientOptions = {}): GeekflareTool<GeekflareWebsiteCheckInput> =>
  defineTool({
    description:
      "Run one website check and return the result: site_status (up/down), dns_records, dnssec, tls_scan " +
      "(certificate and TLS versions), redirect_check, broken_links, load_time, mixed_content, or lighthouse " +
      "(performance/SEO/accessibility scores; slow). Reports findings only.",
    inputSchema: z.object({
      url: z.string().min(1).describe("Website URL or domain, e.g. example.com."),
      check: z.enum(checkNames).describe("Which check to run."),
    }),
    execute: async (input, execOptions) =>
      callGeekflare(WEBSITE_CHECKS[input.check], { url: normalizeUrl(input.url) }, options, execOptions?.abortSignal),
  });

export type GeekflareTools = {
  geekflareSearch: GeekflareTool<GeekflareSearchInput>;
  geekflareScrape: GeekflareTool<GeekflareScrapeInput>;
  geekflareScrapeAsync: GeekflareTool<GeekflareScrapeAsyncInput>;
  geekflareScrapeAsyncStatus: GeekflareTool<GeekflareScrapeAsyncStatusInput>;
  geekflareScrapeAsyncCancel: GeekflareTool<GeekflareScrapeAsyncCancelInput>;
  geekflareCrawl: GeekflareTool<GeekflareCrawlInput>;
  geekflareMap: GeekflareTool<GeekflareMapInput>;
  geekflareScreenshot: GeekflareTool<GeekflareScreenshotInput>;
  geekflareWebsiteCheck: GeekflareTool<GeekflareWebsiteCheckInput>;
};

/** All Geekflare tools, keyed by tool name, sharing the same client options. */
export const geekflareTools = (options: GeekflareClientOptions = {}): GeekflareTools => ({
  geekflareSearch: geekflareSearch(options),
  geekflareScrape: geekflareScrape(options),
  geekflareScrapeAsync: geekflareScrapeAsync(options),
  geekflareScrapeAsyncStatus: geekflareScrapeAsyncStatus(options),
  geekflareScrapeAsyncCancel: geekflareScrapeAsyncCancel(options),
  geekflareCrawl: geekflareCrawl(options),
  geekflareMap: geekflareMap(options),
  geekflareScreenshot: geekflareScreenshot(options),
  geekflareWebsiteCheck: geekflareWebsiteCheck(options),
});
