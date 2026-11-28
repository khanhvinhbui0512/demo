import { useEffect, useRef, useState } from "react";
import type { Data, Layout } from "plotly.js";
import type { NumericCell, Results, Settings, Table } from "./analysis.types";

const colors = ["#164f79", "#0b786c", "#ac4a20", "#684a9d"];
const dashes = ["solid", "dash", "dot", "dashdot"] as const;
const benchmark = "Equal-weight benchmark";
const formatUsd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
const formatPercent = new Intl.NumberFormat("en-US", {
  style: "percent", minimumFractionDigits: 2, maximumFractionDigits: 2,
});

function MetricTable({ table, label, format, name = (value) => value }: {
  table: Table;
  label: string;
  format: (value: number, column: string) => string;
  name?: (value: string) => string;
}) {
  return (
    <div className="table-scroll" tabIndex={0} role="region" aria-label={label}>
      <table>
        <thead><tr><th scope="col">{label}</th>{table.columns.map((column) => (
          <th scope="col" key={column}>{name(column)}</th>
        ))}</tr></thead>
        <tbody>{table.data.map((row, rowIndex) => (
          <tr key={table.index[rowIndex]}>
            <th scope="row">{name(table.index[rowIndex])}</th>
            {row.map((value, index) => (
              <td key={table.columns[index]}>{value === null ? "N/A" : format(value, table.columns[index])}</td>
            ))}
          </tr>
        ))}</tbody>
      </table>
    </div>
  );
}

function Plot({ label, traces, layout }: { label: string; traces: Data[]; layout: Partial<Layout> }) {
  const element = useRef<HTMLDivElement>(null);
  const [error, setError] = useState(false);
  useEffect(() => {
    const node = element.current!;
    let active = true;
    let purge: (() => void) | undefined;
    void import("plotly.js-dist-min").then(({ default: Plotly }) => {
      if (!active) return;
      purge = () => Plotly.purge(node);
      return Plotly.react(node, traces, layout, { responsive: true, displaylogo: false });
    }).catch(() => {
      if (active) setError(true);
    });
    return () => {
      active = false;
      purge?.();
    };
  }, [traces, layout]);
  return (
    <>
      {error && <p className="notice error" role="alert">The chart could not load. The result tables and CSV files are available below.</p>}
      <div className="plot" ref={element} role="img" aria-label={label} />
    </>
  );
}

function downloadCsv(filename: string, rows: Array<Array<string | NumericCell>>) {
  const text = rows.map((row) => row.map((value) => {
    if (value === null) return "";
    return typeof value === "string" ? '"' + value.replaceAll('"', '""') + '"' : String(value);
  }).join(",")).join("\r\n") + "\r\n";
  const url = URL.createObjectURL(new Blob([text], { type: "text/csv;charset=utf-8" }));
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function performanceFormat(value: number, column: string) {
  if (column.endsWith("(USD)")) return formatUsd.format(value);
  if (column === "Annualized Sharpe") return value.toFixed(2);
  return formatPercent.format(value);
}

function explainDrawdown(metrics: Table) {
  const drawdown = metrics.columns.indexOf("Maximum drawdown");
  const netReturn = metrics.columns.indexOf("Net return");
  const drawdowns = metrics.data.map((row) => row[drawdown]);
  const defined = drawdowns.filter((value): value is number => value !== null);
  const best = Math.max(...defined);
  const winners = metrics.index.filter((_, index) => Math.abs((drawdowns[index] ?? -Infinity) - best) <= 1e-12);
  const winner = winners.reduce((current, candidate) => (
    (metrics.data[metrics.index.indexOf(candidate)][netReturn] ?? -Infinity) >
    (metrics.data[metrics.index.indexOf(current)][netReturn] ?? -Infinity) ? candidate : current
  ));
  const benchmarkDrawdown = drawdowns[metrics.index.indexOf(benchmark)]!;
  const gap = ((best - benchmarkDrawdown) * 100).toFixed(2);
  return {
    winner, drawdown: formatPercent.format(Math.abs(best)), tied: winners.length > 1,
    comparison: winner === benchmark ? "" : gap === "0.00"
      ? " It matched the benchmark at the displayed precision."
      : " Its drawdown was " + gap + " percentage points smaller than the benchmark's.",
    net: formatPercent.format(metrics.data[metrics.index.indexOf(winner)][netReturn]!),
  };
}

export function ReturnPreview({ data, marketNames }: { data: Table; marketNames: Record<string, string> }) {
  return (
    <section className="panel">
      <h2>Monthly returns preview</h2>
      <MetricTable table={data} label="Month" name={(name) => Object.hasOwn(marketNames, name) ? marketNames[name] : name}
        format={(value) => value.toFixed(4)} />
    </section>
  );
}

export function ResultsPanel({ result, settings, name, marketNames }: {
  result: Results;
  settings: Settings;
  name: string;
  marketNames: Record<string, string>;
}) {
  const { metrics, values, correlations, weights } = result;
  const interpretation = explainDrawdown(metrics);
  const names = (name: string) => Object.hasOwn(marketNames, name) ? marketNames[name] : name;
  const traceMonths = ["Before purchase", ...values.index.slice(1)];
  const traces: Data[] = values.columns.flatMap((portfolio, index) => {
    const data = values.data.map((row) => row[index]);
    return data.every((value) => value === null) ? [] : [{
      type: "scatter", mode: "lines", name: portfolio, x: traceMonths, y: data,
      line: { color: colors[index], dash: dashes[index], width: 2.5 },
      hovertemplate: "%{y:$,.2f}<extra>%{fullData.name}</extra>",
    }];
  });
  const layout: Partial<Layout> = {
    height: 375, margin: { l: 67, r: 12, t: 15, b: 66 },
    paper_bgcolor: "transparent", plot_bgcolor: "transparent", hovermode: "x unified",
    xaxis: { type: "category", nticks: 7, title: { text: "Month" }, gridcolor: "#e8eeec" },
    yaxis: { tickprefix: "$", tickformat: ",", gridcolor: "#e8eeec" },
    showlegend: false,
  };
  const heat: Data[] = [{
    type: "heatmap", z: correlations.data, x: correlations.columns.map(names),
    y: correlations.index.map(names), zmin: -1, zmax: 1,
    colorscale: [[0, "#a84a1d"], [0.5, "#f5f7f6"], [1, "#174e7e"]],
    texttemplate: correlations.index.length <= 10 ? "%{z:.2f}" : "",
    hoverongaps: false, colorbar: { title: { text: "Correlation" } },
  }];
  const heatLayout: Partial<Layout> = {
    height: 330, margin: { l: 100, r: 10, t: 8, b: 52 },
    paper_bgcolor: "transparent", plot_bgcolor: "transparent",
    xaxis: { automargin: true }, yaxis: { autorange: "reversed", automargin: true },
  };
  const weightRows = {
    index: weights.columns,
    columns: weights.index,
    data: weights.columns.map((_, index) => weights.data.map((row) => row[index])),
  };

  return (
    <div className="analysis" aria-label="Analysis results">
      <section className="panel performance">
        <div className="section-header">
          <div>
            <h2>Performance</h2>
            <p>{name} · {formatUsd.format(settings.initial_capital)} starting capital · {settings.fee_bps} bps fee · {formatPercent.format(settings.annual_risk_free_rate)} annual risk-free rate</p>
          </div>
        </div>
        <div className="periods">
          <span><strong>Estimation</strong> {settings.estimation_period.join(" to ")}</span>
          <span><strong>Evaluation</strong> {settings.evaluation_period.join(" to ")}</span>
        </div>
        {Object.entries(result.issues).map(([portfolio, issue]) => (
          <p className="notice" key={portfolio}>{portfolio} is unavailable. {issue}</p>
        ))}
        <MetricTable table={metrics} label="Portfolio" format={performanceFormat} />
        <p className="insight">
          <strong>{interpretation.winner}</strong> {interpretation.tied ? "tied for" : "had"} the smallest maximum drawdown at {interpretation.drawdown}.
          {interpretation.comparison} Its net return was {interpretation.net}.
        </p>
      </section>

      <section className="panel">
        <h2>Portfolio value (USD)</h2>
        <p>Starting capital before the purchase, followed by month-end values.</p>
        <div className="legend" aria-label="Portfolio legend">
          {traces.map((trace) => {
            const color = colors[values.columns.indexOf(trace.name ?? "")];
            return <span key={trace.name}><i style={{ backgroundColor: color }} />{trace.name}</span>;
          })}
        </div>
        <Plot label="Monthly portfolio value chart" traces={traces} layout={layout} />
      </section>

      <section className="panel">
        <h2>Initial portfolio weights</h2>
        <MetricTable table={weightRows} label="Portfolio" name={names} format={(value) => formatPercent.format(value)} />
      </section>

      <section className="panel">
        <h2>Asset correlations</h2>
        <p>Monthly returns during the estimation period.</p>
        <Plot label="Asset correlation heatmap" traces={heat} layout={heatLayout} />
      </section>

      <section className="panel export-panel">
        <h2>Download results</h2>
        <div className="export-buttons">
          <button type="button" onClick={() => downloadCsv("portfolio_metrics.csv", [
            ["Portfolio", ...metrics.columns], ...metrics.data.map((row, index) => [metrics.index[index], ...row]),
          ])}>Download metrics CSV</button>
          <button type="button" onClick={() => downloadCsv("portfolio_values.csv", [
            ["month", "observation", ...values.columns],
            ...values.data.map((row, index) => [
              values.index[index], index === 0 ? "Before purchase" : "Month end", ...row,
            ]),
          ])}>Download portfolio values CSV</button>
        </div>
      </section>
    </div>
  );
}
