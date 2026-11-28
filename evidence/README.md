# GitHub Pages edition · Local verification

The production build was served under `/portfolio-allocation-pages/` and tested in Chrome on November 28, 2026. The browser and native Streamlit engines received the same CSV bytes and settings. The test compared all four portfolios' unrounded weights, value series, monthly returns, performance metrics, and correlations for both presets.

| User allocation | Ending value | Maximum drawdown | Evidence |
|---|---:|---:|---|
| 60% U.S. | USD 17,714.74 | −52.38% | [Screen capture](demo_analysis.png) · [Metrics CSV](portfolio_metrics.csv) · [Monthly values CSV](portfolio_values.csv) |
| 40% U.S. | USD 16,989.11 | −52.63% | [Metrics CSV](lower_us_metrics.csv) |
| Two assets at 50% each | USD 105.50 | −0.99% | [Hand calculation](hand_calculation.png) · [Metrics CSV](hand_check_metrics.csv) |

The two-asset case starts with USD 101 and a 100 basis point purchase fee. The resulting value path was USD 101.00 before purchase, USD 100.00 after the first month, and USD 105.50 after the second month. The browser also checked download contents, input validation and a 390-pixel viewport. [Blank-return error](invalid_csv.png)

## Local timing comparison

One Chromium run with both servers already listening locally. The Pages first-load timing includes initializing the browser's Python engine. The result timer ends when the performance section appears.

| Milestone | Pages build | Streamlit |
|---|---:|---:|
| Page title appears | 0.08 s | 2.67 s |
| Analyze button becomes ready | 5.48 s | 2.68 s |
| Analyze click to visible results | 0.09 s | 0.10 s |
| Navigation to results | 5.58 s | 2.78 s |

These measurements describe the local run. Use the [raw timing and browser package versions](run.json) and the [verification instructions](../README.md#verify-the-demo) to repeat the test. To time both apps on the same machine, pass `--streamlit-url http://127.0.0.1:8501/` when the Streamlit edition is running.
