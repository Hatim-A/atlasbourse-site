# Data contract and provenance

## Import format

Start with [demo.json](demo.json), which follows this format with invented figures. Save as UTF-8 JSON with schema version 1, a title, currency `MAD` and a nonempty `companies` array. Each company has a ticker `symbol`, a `name`, a `sector` and one or more `periods`. The current parser accepts at most 4 MiB, 300 issuers, 300 periods per issuer and 10,000 observations in total. It rejects duplicate keys, duplicate issuer symbols, ambiguous revisions and untrusted source URL schemes.

| Field | Meaning |
|---|---|
| `year` | Fiscal year label. Import comparable annual periods. |
| `published` | Inclusive date, YYYY-MM-DD, on which this specific evidence becomes eligible. Use the publication date of the exact version if established. |
| `basis` | `consolidated` or `standalone`. Atlas never merges them for a given selection. |
| `revenue` | Positive revenue in full MAD. |
| `netIncome` | Net income in full MAD. For a consolidated filing, use net income attributable to the parent or group share. For standalone filings, use standalone net income. |
| `operatingCashFlow` | Signed net cash from operating activities, or `null`. |
| `capitalExpenditure` | Cash payments for relevant capital expenditures as a positive outflow, or `null`. Exclude acquisitions of financial assets unless the source clearly reports comparable cash capex separately. |
| `totalEquity` | Reported equity, including noncontrolling interests for consolidated reports, or `null`. |
| `netDebt` | Separately sourced comparable net debt, or `null`. |
| `source` | `title`, credential-free HTTPS `url`, and 1-based PDF `page` or `null`. Use optional `dateKind: "observed"` when the exact version's publication date is unknown. In that case, supply a conservative observed-availability date in `published`. |

Financial values use decimal strings in full MAD with up to two fractional digits. Convert source thousands or millions into full MAD before importing. For revisions, keep the same issuer, fiscal year and basis and supply a distinct eligibility date. Where exact same-day ordering is unavailable, select and document one source outside Atlas. The time resolution is one day and does not establish intraday availability.

## Calculations

- **Revenue growth** is the ratio change versus the exact preceding fiscal year on the same accounting basis. The preceding row must already be available at the chosen cutoff.
- **Net margin** divides net income by revenue. In a consolidated view, the numerator is attributable to the parent. Use an operating income series for operating margin.
- **Free cash flow** is operating cash flow less the separately stated cash capex. It is unavailable if either input is missing.
- Financial calculations retain decimal precision. The UI abbreviates numbers, and research and comparison exports retain exact strings and source rows.

## Growth and revision history

The two selected fiscal years use the most recent eligible version at the active cutoff. The change column subtracts the earlier value from the later value in full MAD. Margin change is the difference between four-decimal percentage margins, in percentage points. CAGR equals 100 times the change from one in the ratio of closing to opening value raised to the reciprocal of elapsed fiscal years. The calculation uses 64 significant digits and rounds to four decimal places with half-even rounding. An opening value at or below zero, a negative closing value or a missing endpoint produces an unavailable growth rate. Missing intervening fiscal years do not shorten the interval. Accounting growth rates do not measure investment returns.

The selected year’s evidence lists older eligible versions on the same basis. Each comparison uses the displayed version against a single earlier version. A change can reflect added disclosure or revised reporting. Read the cited documents to determine why the value changed.

## Morocco macro context

[The macro packet](morocco-context.json) contains 2019–2024 observations selected from the World Bank's World Development Indicators. The two series are GDP growth and listed domestic market capitalization as a percentage of GDP. Values retain the API's decimal text. Year order was normalized. The packet records the exact query and retrieval date. The World Bank's series metadata declares CC BY 4.0 and lists underlying contributors. [GDP growth metadata](https://api.worldbank.org/v2/sources/2/series/NY.GDP.MKTP.KD.ZG/metadata?format=json) · [Market cap metadata](https://api.worldbank.org/v2/sources/2/series/CM.MKT.LCAP.GD.ZS/metadata?format=json) · [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)
