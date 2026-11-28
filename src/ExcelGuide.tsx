const templateBase = import.meta.env.BASE_URL + "data/";
const example = [
  "month,A,B",
  "2020-01,0.01,0.04",
  "2020-02,-0.01,0.02",
  "2020-03,0.03,0.03",
  "2020-04,0.10,-0.10",
  "2020-05,0.10,0.00",
].join("\n");

export function ExcelGuide() {
  return (
    <main className="panel excel-guide">
      <h2>Excel format guide</h2>
      <p>Enter monthly returns in the workbook and upload the .xlsx file directly.</p>
      <div className="export-buttons">
        <a href={templateBase + "portfolio_returns_template.xlsx"} download>Download Excel template</a>
        <a href={templateBase + "portfolio_returns_template.csv"} download>Download example CSV</a>
      </div>

      <h3>Prepare the Returns sheet</h3>
      <ul>
        <li>Put <code>month</code> in the first column. Use <code>YYYY-MM</code> text or Excel dates.</li>
        <li>Add at least two asset columns with unique names. Enter decimal returns, such as <code>0.04</code> for 4%.</li>
        <li>Use one complete row per consecutive month. Include at least two estimation months and one later evaluation month.</li>
      </ul>

      <h3>Upload the Excel workbook</h3>
      <ol>
        <li>Save your updated workbook as <strong>.xlsx</strong>.</li>
        <li>Choose <strong>Analysis → Upload CSV or Excel</strong> and select the workbook.</li>
        <li>Check the data preview, choose the weights, and select <strong>Analyze</strong>.</li>
      </ol>
      <p className="guide-source">The app reads the Returns sheet when present, or the first worksheet otherwise.</p>
      <h3>CSV format</h3>
      <pre aria-label="CSV example"><code>{example}</code></pre>
      <p className="guide-source">For CSV, save the Returns sheet as CSV UTF-8 (Comma delimited).</p>
    </main>
  );
}
