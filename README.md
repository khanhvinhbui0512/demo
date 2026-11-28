# International Portfolio Allocation Analyzer

Compare how a change in portfolio allocation would have affected historical return and risk. Use the built-in sample or upload monthly returns for your own assets. The four portfolio strategies share a starting budget, entry fee, and holding period.

## Run the demo

1. Choose **Sample data** and the **Starting allocation · 60% U.S.** preset. The default starting capital is USD 10,000, the purchase fee is 10 basis points, and the annual risk-free rate is 0%.
2. Check the weights and dates, then select **Analyze**. The earlier period runs from January 1991 through December 2005. The later period runs from January 2006 through December 2013.
3. Compare the performance table, value chart, initial weights, and estimation-period correlations. Download the metrics and value series as CSV.
4. Select the **Lower U.S. allocation · 40% U.S.** preset and analyze again. The two user allocations end at USD 17,714.74 and USD 16,989.11, respectively, with maximum drawdowns of 52.38% and 52.63%.

Select **Upload CSV or Excel** to analyze a different dataset. Use a UTF-8 CSV or an `.xlsx` workbook with a first column named `month` and at least two decimal return columns. Use `YYYY-MM` text or Excel dates for month values. The form needs at least two months for estimation and one later month for evaluation.

Open **Excel format guide** in the navigation for a downloadable [Excel workbook](public/data/portfolio_returns_template.xlsx) and [example CSV](public/data/portfolio_returns_template.csv). The app reads the **Returns** sheet when present, or the first worksheet otherwise.

## Build and preview locally

Use Node.js 24 LTS and run these commands from this directory. [Node.js releases](https://nodejs.org/en/about/previous-releases)

```powershell
npm ci
npm run build
npm run preview -- --host 127.0.0.1
```

Open `http://127.0.0.1:4173/portfolio-allocation-pages/`. For development, use `npm run dev -- --host 127.0.0.1` and open the URL printed by Vite. The project path is already configured in `vite.config.ts`.

If this workspace includes portable Node.js under `.toolchain/`, preview the existing build directly from the project directory on Windows.

```powershell
.\.toolchain\node-v24.22.3-win-x64\node.exe .\node_modules\vite\bin\vite.js preview --host 127.0.0.1
```

The source package includes the pinned scientific and Excel wheels in `public/runtime/`. The build verifies their checksums, stages Pyodide 314.0.8 from the locked npm dependency, and serves the complete runtime from the same site. The initial `npm ci` uses the npm registry. To restore missing scientific wheels when their CDN is unreachable, download the full `pyodide-314.0.8.tar.bz2` release and run the commands below. [Pyodide downloads and self-hosting](https://pyodide.org/en/stable/usage/downloading-and-deploying.html) · [Pinned release](https://github.com/pyodide/pyodide/releases/tag/314.0.8)

```powershell
npm run prepare:runtime -- C:\path\to\pyodide-314.0.8.tar.bz2
npm run build
```

## Publish on GitHub Pages

1. Put the contents of this project directory at the root of the GitHub repository, including the hidden `.github` directory. Use `main` as the publishing branch.
2. In **Settings → Pages**, choose **GitHub Actions** as the source. Run **Deploy International Portfolio Allocation Analyzer to GitHub Pages** from the **Actions** tab or push a commit to `main`. The workflow builds the site using the repository's Pages path and publishes the `dist` output. [GitHub Pages setup](https://docs.github.com/en/pages/getting-started-with-github-pages/using-custom-workflows-with-github-pages)
3. Open the URL from the successful deployment in a private browser window. Run both demo presets and upload the Excel template. Include that URL in the eClass submission when submitting the hosted version.

## Data and analysis

- The [sample returns](public/data/sample_returns.csv) contain 276 consecutive months of U.S., German, U.K., and Japanese market returns in USD. Add the monthly `RF` series to `Mkt-RF` for the U.S. market. Use the monthly value-weighted USD `Mkt` column for Germany, the U.K., and Japan. Align on calendar months and divide the source percentages by 100. [U.S. factors data](https://mba.tuck.dartmouth.edu/pages/faculty/ken.french/ftp/F-F_Research_Data_Factors_CSV.zip) · [Country portfolios data](https://mba.tuck.dartmouth.edu/pages/faculty/ken.french/ftp/F-F_International_Countries.zip)
- The user allocation, equal-weight benchmark, global minimum-variance portfolio, and maximum-Sharpe portfolio each buy and hold from the start of evaluation. The fee is applied to the amount invested at purchase. The optimization uses sample estimates calculated from the earlier period.
- The React interface sends the selected file and settings to a Web Worker running Pyodide. The worker uses [data_io.py](public/python/data_io.py) to read returns and [portfolio.py](public/python/portfolio.py) to calculate the results. [browser_bridge.py](public/python/browser_bridge.py) converts the results to JSON for React and Plotly. Uploaded files are processed in the visitor's browser.

## Verify the demo

With the production preview running, use Python 3.12 and an installed copy of Google Chrome. Install the test dependencies in a virtual environment. [Playwright browser channels](https://playwright.dev/python/docs/browsers#google-chrome--microsoft-edge)

```powershell
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r tests/requirements.txt
.\.venv\Scripts\python.exe tests/browser_parity.py
```

The test compares unrounded weight, value, return, metric, and correlation tables against native Python for both presets and the two-asset hand example. It checks CSV and Excel uploads, downloaded results, blank returns, duplicate or missing months, invalid weights, overlapping periods, and a narrow viewport. The hand example should end at USD 105.50 with a maximum drawdown of −0.99%.

Use `--url` followed by the published Pages URL to repeat the checks on a deployment. Local testing writes screenshots and CSVs under `.toolchain/browser-verification/`. The [included verification evidence](evidence/README.md) provides pre-recorded screenshots, CSV outputs, and timings.
