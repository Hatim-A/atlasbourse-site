/**
 * Build a headline snapshot from public RSS links and GDELT DOC 2.0.
 *
 * Usage: node scripts/fetch-news.ts --out public/news.json [--issuers src/issuers.json]
 *
 * Self-contained on purpose: the published site repository runs this file on a
 * schedule without the rest of the source tree. It keeps only headline, link,
 * outlet, language and date. It never stores article text or images.
 *
 * GDELT terms: datasets are available for unlimited and unrestricted use with
 * attribution to the GDELT Project. Requests are spaced at least 6 s apart, as
 * the API asks.
 */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

export type Topic = "market" | "issuers" | "economy";
export interface Article {
  kind?: "topic";
  title: string;
  url: string;
  domain: string;
  language: string;
  country: string;
  published: string;
  topics: Topic[];
  symbols: string[];
}
interface Issuer {
  symbol: string;
  name: string;
  aliases?: string[];
}
interface GdeltArticle {
  url?: unknown;
  title?: unknown;
  seendate?: unknown;
  domain?: unknown;
  language?: unknown;
  sourcecountry?: unknown;
}

const API = "https://api.gdeltproject.org/api/v2/doc/doc";
const MOROCCO = "(Maroc OR Morocco OR Casablanca OR Marocaine OR Moroccan)";
const PAUSE_MS = 6_500;
const MAX_ARTICLES = 300;
const WINDOW_DAYS = 14;
/** Outlets removed on request. Add a domain here to stop listing its headlines. */
export const EXCLUDED_DOMAINS = new Set<string>([]);

export const TOPIC_QUERIES: Array<{ topic: Topic; query: string }> = [
  {
    topic: "market",
    query:
      '("Bourse de Casablanca" OR "Casablanca Stock Exchange" OR "indice MASI" OR "MASI index" OR AMMC OR "marché boursier marocain")',
  },
  {
    topic: "market",
    query:
      '(MASI OR AMMC OR OPCVM OR "introduction en Bourse" OR "emprunt obligataire" OR "augmentation de capital" OR "Casablanca Stock Exchange") sourcecountry:morocco',
  },
  {
    topic: "economy",
    query:
      '("Bank Al-Maghrib" OR "économie marocaine" OR "Moroccan economy" OR "croissance économique au Maroc" OR "inflation au Maroc")',
  },
];

/** Fold accents and case so "Oulmès" matches "OULMES". */
export function fold(text: string) {
  return text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
}

export function issuerQueries(issuers: Issuer[], size = 10) {
  const names = issuers.map((issuer) => issuer.name.replaceAll('"', ""));
  const queries: string[] = [];
  for (let i = 0; i < names.length; i += size) {
    queries.push(
      `(${names
        .slice(i, i + size)
        .map((name) => (name.includes(" ") ? `"${name}"` : name))
        .join(" OR ")}) ${MOROCCO}`,
    );
  }
  return queries;
}

/** GDELT seendate looks like 20261210T143000Z. */
export function isoFromSeenDate(value: string) {
  const m = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/.exec(value);
  if (!m) return null;
  const iso = `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}Z`;
  return !Number.isNaN(Date.parse(iso)) &&
    new Date(iso).toISOString().slice(0, 19) === iso.slice(0, 19)
    ? iso
    : null;
}

export function normalize(raw: GdeltArticle, topic: Topic, issuers: Issuer[]): Article | null {
  if (typeof raw.url !== "string" || typeof raw.title !== "string") return null;
  let url: URL;
  try {
    url = new URL(raw.url);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || url.username || url.password) return null;
  const domain = url.hostname.replace(/^www\./, "");
  if (EXCLUDED_DOMAINS.has(domain)) return null;
  const published = typeof raw.seendate === "string" ? isoFromSeenDate(raw.seendate) : null;
  const title = raw.title.replace(/\s+/g, " ").trim().slice(0, 300);
  if (!published || title.length < 8 || isSiteName(title, domain)) return null;
  const folded = fold(title);
  const symbols = issuers
    .filter(({ name, aliases = [] }) =>
      [name, ...aliases].some((term) =>
        new RegExp(`(^|[^\\p{L}\\p{N}])${escapeRegex(fold(term))}($|[^\\p{L}\\p{N}])`, "u").test(
          folded,
        ),
      ),
    )
    .map(({ symbol }) => symbol);
  return {
    title,
    url: url.href,
    domain,
    language: typeof raw.language === "string" ? raw.language.slice(0, 40) : "",
    country: typeof raw.sourcecountry === "string" ? raw.sourcecountry.slice(0, 60) : "",
    published,
    topics: [topic],
    symbols,
  };
}

/** Pages whose "headline" is only the outlet's name, like "News – Example . de". */
export function isSiteName(title: string, domain: string) {
  const words = fold(title).match(/[\p{L}\p{N}]+/gu) ?? [];
  const site = fold(domain.split(".").at(-2) ?? "");
  return (
    words.length <= 6 &&
    site.length > 2 &&
    fold(title)
      .replace(/[^\p{L}\p{N}]/gu, "")
      .includes(site)
  );
}

function escapeRegex(text: string) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Earlier headlines still inside the window, re-checked against current rules. */
export function carryOver(previous: Article[], now: number) {
  const oldest = now - WINDOW_DAYS * 86_400_000;
  return previous.filter(
    (a) =>
      typeof a?.url === "string" &&
      typeof a.title === "string" &&
      Date.parse(a.published) >= oldest &&
      Date.parse(a.published) <= now &&
      a.url.startsWith("https://") &&
      !EXCLUDED_DOMAINS.has(a.domain) &&
      (a.kind === "topic" || !isSiteName(a.title, a.domain)),
  );
}

/** Merge duplicates by link and by headline, newest first. */
export function merge(articles: Article[]) {
  const byKey = new Map<string, Article>();
  for (const article of articles) {
    const key =
      article.kind === "topic"
        ? article.url
        : fold(article.title)
            .replace(/[^\p{L}\p{N}]+/gu, " ")
            .trim();
    const existing = byKey.get(article.url) ?? byKey.get(key);
    if (existing) {
      existing.topics = [...new Set([...existing.topics, ...article.topics])];
      existing.symbols = [...new Set([...existing.symbols, ...article.symbols])];
      continue;
    }
    const copy = { ...article };
    byKey.set(article.url, copy);
    byKey.set(key, copy);
  }
  return [...new Set(byKey.values())]
    .sort((a, b) => b.published.localeCompare(a.published))
    .slice(0, MAX_ARTICLES);
}

// Only consume explicitly published RSS feeds. No credentials, page crawling,
// images, summaries or publisher article text. Build independent topical labels.
const feeds: [string, Topic][] = [
  ["https://ecoactu.ma/finances/bourse/feed/", "market"],
  ["https://www.challenge.ma/bourse/feed/", "market"],
  ["https://ecoactu.ma/finances/feed/", "market"],
  ["https://leseco.ma/communication-financiere/feed", "issuers"],
  ["https://www.challenge.ma/actualite-finance-maroc/feed/", "market"],
  ["https://www.challenge.ma/entreprises-marches/feed/", "economy"],
  ["https://www.hcp.ma/xml/syndication.rss", "economy"],
  ["https://ecoactu.ma/economie/economie-nationale/feed/", "economy"],
];

const subjects: [RegExp, string][] = [
  [/recensement|demograph/, "Démographie et recensement"],
  [/conjoncture/, "Enquête sur la conjoncture des entreprises"],
  [/egalite professionnelle|morocco4diversity/, "Égalité professionnelle"],
  [
    /commission nationale des investissements/,
    "Investissement · projets de la commission nationale",
  ],
  [/registre du commerce/, "Registre du commerce"],
  [/depots bancaires|les depots/, "Dépôts bancaires"],
  [/commerce de gros/, "Commerce de gros et services"],
  [/aide au logement|daam sakane/, "Aides à l’acquisition de logements"],
  [/bourse de casablanca.*demarre/, "Bourse de Casablanca · ouverture de séance"],
  [/introduction en bourse|\bipo\b/, "IPO"],
  [/\bopa\b|offre publique/, "Offre publique"],
  [/certificats? de depot/, "Certificats de dépôt"],
  [/obligatair|obligations?|hybrides/, "Marché obligataire"],
  [/arnaque|fraude/, "Alerte aux investisseurs"],
  [/3e.*trimestre|\bt3\b/, "Indicateurs du troisième trimestre"],
  [/fin septembre|30 septembre/, "Indicateurs à septembre"],
  [/resultats financiers|chiffre d.affaires|\bpnb\b/, "Résultats financiers"],
  [/fusion|acquisi|rachat/, "Opérations de croissance externe"],
  [/taux directeur|politique monetaire/, "Politique monétaire"],
  [/bourse de casablanca|\bmasi\b/, "Séance à Casablanca"],
  [/campus|education financiere/, "Éducation financière"],
  [/inflation|prix a la consommation/, "Prix à la consommation"],
  [/comptes nationaux/, "Comptabilité nationale"],

  [/territoire/, "Développement territorial"],

  [/investissement/, "Projets d’investissement"],
  [/logement|immobilier/, "Immobilier et logement"],
  [/commerce/, "Commerce"],
  [/energie|gaz naturel/, "Énergie"],
  [/touris/, "Tourisme"],
  [/emplois?|chomage|entrepreneuriat/, "Marché du travail"],
  [/banque|bancaire|credits?/, "Banques et crédit"],
  [/financement/, "Financement"],
  [/assurance/, "Assurances"],
  [/epargne/, "Épargne"],
  [/fiscal|impot/, "Fiscalité"],
  [/croissance|\bpib\b/, "Croissance économique"],
];

function label(title: string, companies: string[]) {
  const words = fold(title);
  const entities = [
    "OCP",
    "AMMC",
    "Watec",
    "Holmarcom",
    "CDG Capital",
    "Bank Al-Maghrib",
    "Saham Bank",
    "CGEM",
    "IFC",
    "Banque mondiale",
    "HCP",
    "OPCVM",
    "BAM",
    "BCE",
    "FMI",
  ].filter((term) => new RegExp(`\\b${fold(term)}\\b`).test(words));
  const subject = subjects.find(([pattern]) => pattern.test(words))?.[1];
  const tags = [...new Set([...companies, ...entities])].slice(0, 3);
  if (words.includes("bkgr")) tags.push("BKGR");
  if (subject) tags.push(subject);
  if (!tags.length) return null;
  if (!subject) tags.push("Actualité financière");
  return tags.join(" · ");
}

// Use the runner's standard XML parser instead of regex or an unpinned npm
// dependency. XML never becomes code. Disallow DTDs, external entities and
// non-UTF8 encodings, and bound the input before starting the subprocess.
export function parseRss(xml: string, feed: string, topic: Topic, issuers: Issuer[]): Article[] {
  if (Buffer.byteLength(xml) > 2_000_000 || xml.includes("\0") || /<!DOCTYPE|<!ENTITY/i.test(xml))
    throw new Error("Unsafe RSS");
  const rows = JSON.parse(
    execFileSync(
      "python3",
      [
        "-I",
        "-c",
        `
import sys, json, xml.etree.ElementTree as ET
root = ET.fromstring(sys.stdin.buffer.read().decode("utf-8-sig"))
print(json.dumps([[item.findtext(tag, "") for tag in ("title", "link", "pubDate")]
    for item in root.findall("./channel/item")[:100]]))
`,
      ],
      { input: xml, encoding: "utf8", timeout: 4000, maxBuffer: 512_000 },
    ),
  ) as string[][];
  const articles: Article[] = [];
  for (const [title, href, date] of rows) {
    const stamp = Date.parse(date);
    if (!Number.isFinite(stamp)) continue;
    const normalized = normalize(
      {
        title,
        url: href,
        language: "French",
        sourcecountry: "Morocco",
        seendate: `${new Date(stamp).toISOString().replace(/[-:]/g, "").slice(0, 15)}Z`,
      },
      topic,
      issuers,
    );
    if (!normalized || new URL(normalized.url).origin !== new URL(feed).origin) continue;
    const summary = label(
      title,
      issuers.filter((i) => normalized.symbols.includes(i.symbol)).map((i) => i.name),
    );
    if (!summary) continue;
    if (normalized.symbols.length && topic !== "issuers") normalized.topics.push("issuers");
    articles.push({ ...normalized, title: summary, kind: "topic" });
  }
  return articles;
}

async function bodyText(response: Response) {
  if (!response.ok || !response.body) throw new Error(`HTTP ${response.status}`);
  const chunks: Buffer[] = [];
  let bytes = 0;
  const reader = response.body.getReader();
  while (true) {
    const { done, value: chunk } = await reader.read();
    if (done) break;
    bytes += chunk.byteLength;
    if (bytes > 2_000_000) {
      await reader.cancel();
      throw new Error("Oversized response");
    }
    chunks.push(Buffer.from(chunk));
  }
  return Buffer.concat(chunks).toString("utf8");
}

export function selectSnapshot(collected: Article[], previous: Article[], now: number) {
  const fresh = carryOver(collected, now);
  if (!fresh.length) return null;
  return merge([...fresh, ...carryOver(previous, now)]);
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function search(query: string) {
  const url = new URL(API);
  for (const [key, value] of Object.entries({
    query,
    mode: "artlist",
    format: "json",
    maxrecords: "100",
    sort: "datedesc",
    timespan: `${WINDOW_DAYS}d`,
  })) {
    url.searchParams.set(key, value);
  }
  for (let attempt = 0; attempt < 2; attempt++) {
    const response = await fetch(url, {
      headers: { "User-Agent": "open-news-snapshot/1.0 (GitHub Actions)" },
      signal: AbortSignal.timeout(11_000),
    });
    if (response.status === 429) {
      if (attempt > 0) break;
      await sleep(PAUSE_MS * (attempt + 2));
      continue;
    }
    if (!response.ok) throw new Error(`GDELT answered ${response.status}`);
    const text = await bodyText(response);
    // GDELT returns an empty body or a plain-text notice when nothing matches.
    if (!text.trim().startsWith("{")) {
      if (text.trim())
        process.stderr.write(
          `GDELT notice for ${query.slice(0, 60)}…: ${text.trim().slice(0, 200)}\n`,
        );
      throw new Error("Invalid GDELT response");
    }
    const body = JSON.parse(text) as { articles?: GdeltArticle[] };
    return Array.isArray(body.articles) ? body.articles : [];
  }
  throw new Error("GDELT kept rate limiting this runner");
}

function option(name: string) {
  const index = process.argv.indexOf(name);
  return index > 0 ? process.argv[index + 1] : undefined;
}

async function main() {
  const out = option("--out");
  if (!out) {
    process.stderr.write(
      "Usage: node scripts/fetch-news.ts --out news.json [--issuers issuers.json]\n",
    );
    process.exitCode = 2;
    return;
  }
  const issuersPath = option("--issuers");
  const issuers: Issuer[] =
    issuersPath && existsSync(issuersPath)
      ? (JSON.parse(readFileSync(issuersPath, "utf8")).issuers as Issuer[])
      : [];
  const plan = [
    ...TOPIC_QUERIES,
    ...issuerQueries(issuers).map((query) => ({ topic: "issuers" as const, query })),
  ];
  const collected: Article[] = [];
  let succeeded = 0;
  for (const [feed, topic] of feeds) {
    try {
      const response = await fetch(feed, {
        signal: AbortSignal.timeout(12_000),
        redirect: "error",
      });
      const rows = parseRss(await bodyText(response), feed, topic, issuers);
      if (rows.length) succeeded++;
      collected.push(...rows);
      console.log(new URL(feed).hostname, rows.length, "topic links");
    } catch (error) {
      console.warn("RSS unavailable", new URL(feed).hostname, (error as Error).message);
    }
  }
  const deadline = Date.now() + 150_000;
  let failures = 0;
  for (const [index, { topic, query }] of plan.entries()) {
    if (Date.now() >= deadline || failures >= 2) break;
    if (index > 0) await sleep(PAUSE_MS);
    try {
      for (const raw of await search(query)) {
        const article = normalize(raw, topic, issuers);
        if (article) collected.push(article);
      }
      failures = 0;
      succeeded++;
    } catch (error) {
      failures++;
      process.stderr.write(`Skipped a ${topic} query: ${(error as Error).message}\n`);
    }
  }
  if (!succeeded) {
    // Keep the previous snapshot rather than publishing an empty one.
    process.stderr.write(
      "No source responded successfully. Left the existing snapshot unchanged.\n",
    );
    process.exitCode = 1;
    return;
  }
  let previous: Article[] = [];
  let priorPartial: unknown;
  if (existsSync(out)) {
    try {
      const body = JSON.parse(readFileSync(out, "utf8")) as {
        articles?: unknown;
        partial?: unknown;
      };
      priorPartial = body.partial;
      previous = Array.isArray(body.articles) ? (body.articles as Article[]) : [];
    } catch {
      // An unreadable previous snapshot is simply replaced.
    }
  }
  // Fresh results first, so their tags win; earlier headlines carry over so a
  // run that GDELT partly rate-limits does not shrink the feed.
  const articles = selectSnapshot(collected, previous, Date.now());
  if (!articles) {
    console.error("No recent entries. Snapshot unchanged.");
    process.exitCode = 1;
    return;
  }
  const partial = succeeded < feeds.length + plan.length;
  if (priorPartial === partial && JSON.stringify(previous) === JSON.stringify(articles)) {
    process.stdout.write("No new headlines. Left the snapshot unchanged.\n");
    return;
  }
  const snapshot = {
    schemaVersion: 1,
    generated: new Date().toISOString(),
    partial,
    feeds: feeds.map(([url]) => url),
    source: {
      name: "The GDELT Project",
      url: "https://www.gdeltproject.org/",
      terms: "https://www.gdeltproject.org/about.html",
    },
    articles,
  };
  writeFileSync(out, `${JSON.stringify(snapshot, null, 1)}\n`);
  process.stdout.write(
    `Wrote ${snapshot.articles.length} links. ${succeeded} of ${plan.length + feeds.length} requests returned results or a valid response.\n`,
  );
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
