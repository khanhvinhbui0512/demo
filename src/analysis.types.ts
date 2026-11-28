export type NumericCell = number | null;

export interface Table {
  index: string[];
  columns: string[];
  data: NumericCell[][];
}

export interface Preview {
  assets: string[];
  months: string[];
  table: Table;
  versions: Record<string, string>;
}

export interface Settings {
  user_weights: Record<string, number>;
  estimation_period: [string, string];
  evaluation_period: [string, string];
  initial_capital: number;
  fee_bps: number;
  annual_risk_free_rate: number;
}

export interface Results {
  weights: Table;
  values: Table;
  monthly_returns: Table;
  metrics: Table;
  correlations: Table;
  issues: Record<string, string>;
}

export type Operation = { contents: ArrayBuffer; filename: string } & (
  | { type: "preview" }
  | { type: "analysis"; settings: Settings }
);

export type WorkerRequest = Operation & { id: number };
export type WorkerReply =
  | { id: number; type: "preview"; data: Preview }
  | { id: number; type: "analysis"; data: Results }
  | { id: number; type: "error"; message: string };
