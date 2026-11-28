import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { requestAnalysis } from "./analysis.client";
import type { Preview, Results, Settings } from "./analysis.types";
import { ExcelGuide } from "./ExcelGuide";
import { ResultsPanel, ReturnPreview } from "./ResultsPanel";

const sampleFile = import.meta.env.BASE_URL + "data/sample_returns.csv";
const sampleName = "Kenneth French sample";
const marketNames: Record<string, string> = {
  US: "United States", DE: "Germany", UK: "United Kingdom", JP: "Japan",
};
const presets = {
  starting: { US: "60", DE: "15", UK: "15", JP: "10" },
  lower: { US: "40", DE: "20", UK: "20", JP: "20" },
};

type Source = "sample" | "upload";
type Preset = keyof typeof presets;

interface Dataset {
  name: string;
  filename: string;
  source: Source;
  contents: ArrayBuffer;
  preview: Preview;
}

interface Form {
  weights: Record<string, string>;
  estimationStart: string;
  estimationEnd: string;
  evaluationStart: string;
  evaluationEnd: string;
  capital: string;
  fee: string;
  rate: string;
}

interface Run {
  result: Results;
  settings: Settings;
}

function defaultForm(dataset: Dataset): Form {
  const { months, assets } = dataset.preview;
  const split = Math.max(2, Math.floor(months.length * 0.7));
  const share = Math.floor(10_000 / assets.length);
  const remainder = 10_000 % assets.length;
  return {
    weights: dataset.source === "sample" ? presets.starting : Object.fromEntries(
      assets.map((asset, index) => [asset, String((share + Number(index < remainder)) / 100)]),
    ),
    estimationStart: months[0],
    estimationEnd: dataset.source === "sample" ? "2005-12" : months[split - 1] ?? months[months.length - 1],
    evaluationStart: dataset.source === "sample" ? "2006-01" : months[split] ?? months[months.length - 1],
    evaluationEnd: months[months.length - 1],
    capital: "10000",
    fee: "10",
    rate: "0",
  };
}

export default function App() {
  const [section, setSection] = useState<"analysis" | "guide">("analysis");
  const [source, setSource] = useState<Source>("sample");
  const [dataset, setDataset] = useState<Dataset>();
  const [form, setForm] = useState<Form>();
  const [preset, setPreset] = useState<Preset>("starting");
  const [run, setRun] = useState<Run>();
  const [error, setError] = useState("");
  const [status, setStatus] = useState<"data" | "analysis" | "">("data");
  const [previewOpen, setPreviewOpen] = useState(false);
  const generation = useRef(0);

  async function loadDataset(name: string, kind: Source, read: () => Promise<ArrayBuffer>) {
    const id = ++generation.current;
    setDataset(undefined);
    setForm(undefined);
    setRun(undefined);
    setPreset("starting");
    setError("");
    setStatus("data");
    setPreviewOpen(false);
    try {
      const contents = await read();
      if (id !== generation.current) return;
      const filename = kind === "sample" ? "sample_returns.csv" : name;
      const reply = await requestAnalysis({ type: "preview", contents, filename });
      if (id !== generation.current || reply.type !== "preview") return;
      const next = { name, filename, source: kind, contents, preview: reply.data };
      setDataset(next);
      setForm(defaultForm(next));
    } catch (failure) {
      if (id === generation.current) setError(failure instanceof Error ? failure.message : "Unable to load data.");
    } finally {
      if (id === generation.current) setStatus("");
    }
  }

  function loadSample() {
    return loadDataset(sampleName, "sample", async () => {
      const response = await fetch(sampleFile);
      if (!response.ok) throw new Error("The sample CSV could not be loaded.");
      return response.arrayBuffer();
    });
  }

  useEffect(() => {
    void loadSample();
    return () => { generation.current += 1; };
  }, []);

  function switchSource(next: Source) {
    setSource(next);
    if (next === "sample") {
      void loadSample();
    } else {
      generation.current += 1;
      setDataset(undefined);
      setForm(undefined);
      setRun(undefined);
      setError("");
      setStatus("");
    }
  }

  function selectPreset(next: Preset) {
    generation.current += 1;
    setPreset(next);
    setForm((current) => current && { ...current, weights: presets[next] });
    setRun(undefined);
    setError("");
    setStatus("");
  }

  function update(key: Exclude<keyof Form, "weights">, value: string) {
    setForm((current) => current && { ...current, [key]: value });
  }

  async function analyze(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!dataset || !form) return;
    const id = ++generation.current;
    setError("");
    setRun(undefined);
    const settings: Settings = {
      user_weights: Object.fromEntries(
        Object.entries(form.weights).map(([asset, weight]) => [asset, Number(weight) / 100]),
      ),
      estimation_period: [form.estimationStart, form.estimationEnd],
      evaluation_period: [form.evaluationStart, form.evaluationEnd],
      initial_capital: Number(form.capital),
      fee_bps: Number(form.fee),
      annual_risk_free_rate: Number(form.rate) / 100,
    };
    setStatus("analysis");
    try {
      const reply = await requestAnalysis({
        type: "analysis", contents: dataset.contents, filename: dataset.filename, settings,
      });
      if (id === generation.current && reply.type === "analysis") {
        setRun({ result: reply.data, settings });
      }
    } catch (failure) {
      if (id === generation.current) setError(failure instanceof Error ? failure.message : "Analysis failed.");
    } finally {
      if (id === generation.current) setStatus("");
    }
  }

  const assets = dataset?.preview.assets ?? [];
  const months = dataset?.preview.months ?? [];
  const names = source === "sample" ? marketNames : {};
  const total = form ? Object.values(form.weights).reduce((sum, value) => sum + Number(value), 0) : 0;

  return (
    <div className="shell">
      <header className="site-header">
        <div className="brand-mark" aria-hidden="true"><i /><i /><i /></div>
        <div>
          <h1>International Portfolio Allocation Analyzer</h1>
          <p>Compare portfolio allocations by historical return and risk.</p>
        </div>
      </header>

      <nav className="segmented section-nav" aria-label="App sections">
        <button type="button" aria-pressed={section === "analysis"} onClick={() => setSection("analysis")}>Analysis</button>
        <button type="button" aria-pressed={section === "guide"} onClick={() => setSection("guide")}>Excel format guide</button>
      </nav>

      {section === "guide" ? <ExcelGuide /> : <main className="workspace">
        <aside className="controls" aria-label="Analysis controls">
          <section className="panel data-panel">
            <h2>Data source</h2>
            <div className="segmented" role="group" aria-label="Data source">
              <button type="button" aria-pressed={source === "sample"} onClick={() => switchSource("sample")}>Sample data</button>
              <button type="button" aria-pressed={source === "upload"} onClick={() => switchSource("upload")}>Upload CSV or Excel</button>
            </div>
            {source === "upload" && (
              <label className="file-field">Monthly returns file
                <input type="file" accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" onChange={(event) => {
                  const file = event.currentTarget.files?.[0];
                  if (file) void loadDataset(file.name, "upload", () => file.arrayBuffer());
                  else switchSource("upload");
                }} />
                <small>CSV or XLSX · month first · decimal returns</small>
              </label>
            )}
            {dataset && (
              <div className="data-facts">
                <strong>{dataset.name}</strong>
                <span>{months.length} months · {assets.length} assets</span>
                <span>{months[0]} to {months[months.length - 1]}</span>
                <button className="text-button" type="button" aria-expanded={previewOpen}
                  onClick={() => setPreviewOpen(!previewOpen)}>
                  {previewOpen ? "Hide preview" : "Preview returns"}
                </button>
              </div>
            )}
            {status === "data" && <p className="status" role="status">Loading data and the Python engine…</p>}
            {!dataset && !status && error && source === "sample" && (
              <button type="button" className="text-button" onClick={() => void loadSample()}>Retry sample</button>
            )}
          </section>

          {dataset && form && months.length >= 3 && (
            <form className="panel form-panel" onSubmit={(event) => void analyze(event)}>
              <h2>Portfolio setup</h2>
              {source === "sample" && (
                <label className="field">Demo allocation
                  <select value={preset} onChange={(event) => selectPreset(event.target.value as Preset)}>
                    <option value="starting">Starting allocation · 60% U.S.</option>
                    <option value="lower">Lower U.S. allocation · 40% U.S.</option>
                  </select>
                </label>
              )}

              <fieldset>
                <legend>Initial weights (%)</legend>
                <div className="field-grid">
                  {assets.map((asset) => (
                    <label className="field" key={asset}>{Object.hasOwn(names, asset) ? names[asset] : asset}
                      <input type="number" required min="0" max="100" step="any"
                        value={form.weights[asset]}
                        onChange={(event) => setForm({
                          ...form, weights: { ...form.weights, [asset]: event.target.value },
                        })} />
                    </label>
                  ))}
                </div>
                <p className={Math.abs(total - 100) < 0.000001 ? "weight-total" : "weight-total invalid-weight"}>
                  Total weight <strong>{total.toFixed(2)}%</strong>
                </p>
              </fieldset>

              <fieldset>
                <legend>Study periods</legend>
                <div className="field-grid">
                  {([
                    ["estimationStart", "Estimation start"],
                    ["estimationEnd", "Estimation end"],
                    ["evaluationStart", "Evaluation start"],
                    ["evaluationEnd", "Evaluation end"],
                  ] as const).map(([key, label]) => (
                    <label className="field" key={key}>{label}
                      <select value={form[key]} onChange={(event) => update(key, event.target.value)}>
                        {months.map((month) => <option key={month}>{month}</option>)}
                      </select>
                    </label>
                  ))}
                </div>
              </fieldset>

              <fieldset>
                <legend>Investment assumptions</legend>
                <div className="field-grid">
                  <label className="field">Starting capital (USD)
                    <input type="number" required min="0.01" step="any"
                      value={form.capital} onChange={(event) => update("capital", event.target.value)} />
                  </label>
                  <label className="field">Purchase fee (bps)
                    <input type="number" required min="0" step="any"
                      value={form.fee} onChange={(event) => update("fee", event.target.value)} />
                  </label>
                  <label className="field span-two">Annual risk-free rate (%)
                    <input type="number" required step="any"
                      value={form.rate} onChange={(event) => update("rate", event.target.value)} />
                  </label>
                </div>
              </fieldset>

              <button className="primary-button" type="submit" disabled={status === "analysis"}>
                {status === "analysis" ? "Analyzing…" : "Analyze"}
              </button>
            </form>
          )}
        </aside>

        <div className="results">
          {error && <div className="notice error" role="alert">{error}</div>}
          {dataset && months.length < 3 && (
            <div className="notice" role="status">Include at least three months for estimation and evaluation.</div>
          )}
          {dataset && previewOpen && <ReturnPreview data={dataset.preview.table} marketNames={names} />}
          {run && dataset ? (
            <ResultsPanel result={run.result} settings={run.settings} name={dataset.name} marketNames={names} />
          ) : !error && (
            <section className="panel overview">
              <h2>Portfolio comparison</h2>
              <p>Set your weights and select <strong>Analyze</strong> to compare all four portfolios.</p>
              <dl className="portfolio-list">
                <div><dt>User allocation</dt><dd>The weights entered in the form.</dd></div>
                <div><dt>Equal-weight benchmark</dt><dd>Divide starting capital evenly among the assets.</dd></div>
                <div><dt>Global minimum variance</dt><dd>Minimize estimated return variance.</dd></div>
                <div><dt>Maximum Sharpe</dt><dd>Maximize estimated excess return per unit of risk.</dd></div>
              </dl>
            </section>
          )}
        </div>
      </main>}
    </div>
  );
}
