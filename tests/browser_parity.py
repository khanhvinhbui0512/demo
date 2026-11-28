"""Check the production site against native Python and a hand-calculated example."""

import argparse
from io import BytesIO
import json
from pathlib import Path
import sys
from time import perf_counter

import numpy as np
from openpyxl import Workbook
import pandas as pd
from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "public" / "data"
sys.path.insert(0, str(ROOT / "public" / "python"))

from data_io import DEMO_PERIODS, read_returns_csv
from portfolio import compare_portfolios

STARTING = {"US": 0.60, "DE": 0.15, "UK": 0.15, "JP": 0.10}
LOWER = {"US": 0.40, "DE": 0.20, "UK": 0.20, "JP": 0.20}
USER = "User allocation"
TITLE = "International Portfolio Allocation Analyzer"
WORKER_CAPTURE = """
    window.portfolioReplies = [];
    const BrowserWorker = window.Worker;
    window.Worker = class extends BrowserWorker {
        constructor(...args) {
            super(...args);
            this.addEventListener("message", ({data}) => window.portfolioReplies.push(data));
        }
    };
"""


def expect_result(page):
    expect(page.get_by_role("heading", name="Performance", exact=True)).to_be_visible(timeout=30_000)
    return page.evaluate("window.portfolioReplies.filter(reply => reply.type === 'analysis').at(-1).data")


def analyze(page):
    page.get_by_role("button", name="Analyze", exact=True).click()
    return expect_result(page)


def download(page, name, path):
    with page.expect_download() as result:
        page.get_by_role("button", name=name, exact=True).click()
    result.value.save_as(path)


def check_tables(received, reference):
    assert received["issues"] == reference.issues
    for name in ("weights", "values", "monthly_returns", "metrics", "correlations"):
        result = received[name]
        expected = getattr(reference, name)
        assert result["index"] == expected.index.astype(str).tolist(), name
        assert result["columns"] == expected.columns.tolist(), name
        np.testing.assert_allclose(
            np.array(result["data"], dtype=float), expected.to_numpy(dtype=float),
            rtol=1e-7, atol=1e-8, equal_nan=True, err_msg=name,
        )


def check_export(reference, metrics_path, values_path=None):
    metrics = pd.read_csv(metrics_path, index_col="Portfolio")
    assert metrics.columns.tolist() == reference.metrics.columns.tolist()
    assert metrics.index.tolist() == reference.metrics.index.tolist()
    np.testing.assert_allclose(metrics.to_numpy(), reference.metrics.to_numpy(), rtol=1e-7, atol=1e-8)
    if values_path:
        values = pd.read_csv(values_path, index_col="month")
        assert values.pop("observation").tolist() == ["Before purchase"] + ["Month end"] * (len(values) - 1)
        assert values.columns.tolist() == reference.values.columns.tolist()
        assert values.index.tolist() == reference.values.index.astype(str).tolist()
        np.testing.assert_allclose(values.to_numpy(), reference.values.to_numpy(), rtol=1e-7, atol=1e-8)


def check_invalid_upload(page, name, content, message, mime_type="text/csv"):
    page.get_by_label("Monthly returns file").set_input_files({
        "name": name, "mimeType": mime_type, "buffer": content,
    })
    expect(page.get_by_role("alert")).to_contain_text(message, timeout=12_000)
    expect(page.get_by_role("heading", name="Performance", exact=True)).to_have_count(0)


def run_browser(url, evidence, reference_url):
    evidence.mkdir(parents=True, exist_ok=True)
    sample = read_returns_csv((DATA / "sample_returns.csv").read_bytes())
    periods = DEMO_PERIODS[0][1:], DEMO_PERIODS[1][1:]
    timing = {}

    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(channel="chrome", headless=True)
        context = browser.new_context(viewport={"width": 1440, "height": 1000}, accept_downloads=True)
        page = context.new_page()
        page.add_init_script(WORKER_CAPTURE)
        page.set_default_timeout(15_000)
        failures = []
        page.on("pageerror", lambda error: failures.append(str(error)))

        start = perf_counter()
        page.goto(url, wait_until="domcontentloaded")
        expect(page).to_have_title(TITLE)
        expect(page.get_by_role("heading", name=TITLE, exact=True)).to_be_visible()
        timing["Pages title"] = perf_counter() - start
        expect(page.get_by_role("button", name="Analyze", exact=True)).to_be_enabled(timeout=90_000)
        timing["Pages inputs ready"] = perf_counter() - start
        loaded = page.evaluate("window.portfolioReplies.find(reply => reply.type === 'preview').data")
        assert len(loaded["months"]) == 276
        assert page.get_by_label("Estimation end").input_value() == "2005-12"
        assert page.get_by_label("Evaluation start").input_value() == "2006-01"

        starting = compare_portfolios(sample, STARTING, *periods)
        assert round(starting.metrics.loc[USER, "Ending value (USD)"], 2) == 17714.74
        analyze_start = perf_counter()
        check_tables(analyze(page), starting)
        timing["Pages Analyze to results"] = perf_counter() - analyze_start
        timing["Pages navigation to results"] = perf_counter() - start
        plots = page.locator(".js-plotly-plot .main-svg")
        expect(plots.first).to_be_visible(timeout=30_000)
        expect(page.locator(".js-plotly-plot")).to_have_count(2)
        page.screenshot(path=evidence / "demo_analysis.png", full_page=True)
        download(page, "Download metrics CSV", evidence / "portfolio_metrics.csv")
        download(page, "Download portfolio values CSV", evidence / "portfolio_values.csv")
        check_export(starting, evidence / "portfolio_metrics.csv", evidence / "portfolio_values.csv")

        page.get_by_label("United States", exact=True).fill("61")
        page.get_by_role("button", name="Analyze", exact=True).click()
        expect(page.get_by_role("alert")).to_contain_text("add up to 100%")
        page.get_by_label("United States", exact=True).fill("60")
        page.get_by_label("Evaluation start").select_option("2005-12")
        page.get_by_role("button", name="Analyze", exact=True).click()
        expect(page.get_by_role("alert")).to_contain_text("must end before")
        page.get_by_label("Evaluation start").select_option("2006-01")
        page.get_by_label("Demo allocation").select_option("lower")
        expect(page.get_by_label("United States", exact=True)).to_have_value("40")
        lower = compare_portfolios(sample, LOWER, *periods)
        assert round(lower.metrics.loc[USER, "Ending value (USD)"], 2) == 16989.11
        check_tables(analyze(page), lower)
        download(page, "Download metrics CSV", evidence / "lower_us_metrics.csv")
        check_export(lower, evidence / "lower_us_metrics.csv")

        page.get_by_role("button", name="Upload CSV or Excel", exact=True).click()
        upload = page.get_by_label("Monthly returns file")
        template_csv = DATA / "portfolio_returns_template.csv"
        upload.set_input_files(template_csv)
        expect(page.get_by_role("button", name="Analyze", exact=True)).to_be_enabled()
        page.get_by_label("Starting capital (USD)").fill("101")
        page.get_by_label("Purchase fee (bps)").fill("100")
        source = read_returns_csv(template_csv.read_bytes())
        expected = compare_portfolios(
            source, {"A": 0.5, "B": 0.5}, ("2020-01", "2020-03"), ("2020-04", "2020-05"),
            initial_capital=101, fee_bps=100,
        )
        assert round(expected.metrics.loc[USER, "Ending value (USD)"], 2) == 105.50
        assert round(expected.metrics.loc[USER, "Maximum drawdown"] * 100, 2) == -0.99
        check_tables(analyze(page), expected)
        download(page, "Download metrics CSV", evidence / "hand_check_metrics.csv")
        check_export(expected, evidence / "hand_check_metrics.csv")
        expect(page.locator(".js-plotly-plot")).to_have_count(2)
        page.screenshot(path=evidence / "hand_calculation.png", full_page=True)

        upload.set_input_files(DATA / "portfolio_returns_template.xlsx")
        expect(page.get_by_text("portfolio_returns_template.xlsx", exact=True).first).to_be_visible()
        expect(page.get_by_role("button", name="Analyze", exact=True)).to_be_enabled()
        page.get_by_label("Starting capital (USD)").fill("101")
        page.get_by_label("Purchase fee (bps)").fill("100")
        check_tables(analyze(page), expected)

        check_invalid_upload(
            page, "duplicate.csv", b"month,A,B\n2020-01,0,0\n2020-01,0,0\n",
            "CSV line 3 repeats the month",
        )
        check_invalid_upload(
            page, "gap.csv", b"month,A,B\n2020-01,0,0\n2020-03,0,0\n",
            "missing 2020-02",
        )
        check_invalid_upload(
            page, "invalid_returns.csv", b"month,A,B\n2020-01,0.01,0.04\n2020-02,-0.01,\n",
            "CSV line 3, column 'B' has a blank return.",
        )
        page.screenshot(path=evidence / "invalid_csv.png")

        workbook = Workbook()
        workbook.active.title = "Returns"
        workbook.active.append(["month", "A", "B"])
        workbook.active.append(["2020-01", 0.01, 0.04])
        workbook.active.append(["2020-02", -0.01, None])
        with BytesIO() as stream:
            workbook.save(stream)
            check_invalid_upload(
                page, "invalid_returns.xlsx", stream.getvalue(),
                "Excel row 3, column 'B' has a blank return.",
                mime_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            )
        page.screenshot(path=evidence / "invalid_xlsx.png")

        page.set_viewport_size({"width": 390, "height": 844})
        page.get_by_role("button", name="Sample data", exact=True).click()
        expect(page.get_by_role("button", name="Analyze", exact=True)).to_be_enabled()
        analyze(page)
        expect(page.locator(".js-plotly-plot")).to_have_count(2)
        assert page.evaluate("document.documentElement.scrollWidth <= window.innerWidth + 1")
        assert not failures, failures

        if reference_url:
            reference_page = context.new_page()
            start = perf_counter()
            reference_page.goto(reference_url, wait_until="domcontentloaded")
            expect(reference_page.get_by_role("heading", name=TITLE, exact=True)).to_be_visible(timeout=30_000)
            timing["Streamlit title"] = perf_counter() - start
            expect(reference_page.get_by_role("button", name="Analyze", exact=True)).to_be_enabled()
            timing["Streamlit inputs ready"] = perf_counter() - start
            analyze_start = perf_counter()
            reference_page.get_by_role("button", name="Analyze", exact=True).click()
            expect(reference_page.get_by_role("heading", name="Performance", exact=True)).to_be_visible()
            timing["Streamlit Analyze to results"] = perf_counter() - analyze_start
            timing["Streamlit navigation to results"] = perf_counter() - start
        browser.close()

    report = {"browser_packages": loaded["versions"], "seconds": timing}
    (evidence / "run.json").write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    print("Browser package versions:", loaded["versions"])
    print("Both presets, Python parity, CSV exports, CSV and Excel uploads, hand calculation, input validation, and mobile layout passed.")
    for label, seconds in timing.items():
        print(f"{label}: {seconds:.2f} seconds")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--url", default="http://127.0.0.1:4173/portfolio-allocation-pages/")
    parser.add_argument("--streamlit-url")
    parser.add_argument("--evidence", type=Path, default=ROOT / ".toolchain" / "browser-verification")
    arguments = parser.parse_args()
    run_browser(arguments.url, arguments.evidence, arguments.streamlit_url)
