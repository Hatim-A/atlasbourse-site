# Demo data

**Every financial figure on the public AtlasBourse site is invented.** None of them is a real result of the company it is shown under, and none comes from a filing. Do not use them for research or investment decisions.

## Why the site uses invented figures

Listed companies publish their annual reports on their own websites. The legal notices of the companies we checked forbid reproducing or extracting their content without written consent, so the public site does not republish figures from those reports. Two other companies also restrict the use of their names, so they are left out of the demo and the directory entirely.

## What is real and what is not

| Part of the site | Real or invented |
| --- | --- |
| Company names, tickers and sectors | Real, from the [issuer directory](issuers.json). Each ticker was confirmed on the company's own website |
| Revenue, income, cash flow, capital expenditure and equity | **Invented** by a seeded generator, so they stay the same between releases |
| Publication dates and sources | **Invented.** Every source link points to this page |
| Market context (World Bank indicators) | Real, under CC BY 4.0 ([data sources](data-sources.md)) |
| News headlines | Real headlines from GDELT and public RSS feeds, linking to the publishers |

The demo dataset is [demo.json](demo.json). It follows the [import format](data-contract.md).

## Research real figures

Prepare a dataset from the filings you are entitled to use, in the [import format](data-contract.md), and open it with **Import dataset** in the menu. The file stays in your browser and is not uploaded.
