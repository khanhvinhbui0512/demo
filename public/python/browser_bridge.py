"""Expose the shared analysis as JSON to the browser worker."""

import json
from pathlib import Path

import numpy as np
import pandas as pd
import scipy

from data_io import read_returns_file
from portfolio import compare_portfolios

INPUT = Path("/portfolio/input")


def _table(frame):
    frame = frame.copy()
    frame.index = frame.index.map(str)
    return json.loads(frame.to_json(orient="split", double_precision=15))


def inspect_file(filename):
    try:
        returns = read_returns_file(INPUT.read_bytes(), filename)
        return json.dumps({"data": {
            "assets": returns.columns.tolist(),
            "months": returns.index.astype(str).tolist(),
            "table": _table(returns.head(6)),
            "versions": {"NumPy": np.__version__, "pandas": pd.__version__, "SciPy": scipy.__version__},
        }})
    except ValueError as error:
        return json.dumps({"error": str(error)})


def analyze_file(filename, settings_json):
    try:
        returns = read_returns_file(INPUT.read_bytes(), filename)
        result = compare_portfolios(returns, **json.loads(settings_json))
        return json.dumps({"data": {
            "weights": _table(result.weights),
            "values": _table(result.values),
            "monthly_returns": _table(result.monthly_returns),
            "metrics": _table(result.metrics),
            "correlations": _table(result.correlations),
            "issues": result.issues,
        }})
    except ValueError as error:
        return json.dumps({"error": str(error)})
