"""Estimate portfolio weights and compare buy-and-hold performance."""

from collections.abc import Mapping
from dataclasses import dataclass
from datetime import date
from math import expm1, log1p

import numpy as np
import pandas as pd
from scipy.optimize import minimize

# Each row gives the CSV column, market name, and the two demo weights in percent.
DEMO_ALLOCATIONS = (
    ("US", "United States", 60, 40),
    ("DE", "Germany", 15, 20),
    ("UK", "United Kingdom", 15, 20),
    ("JP", "Japan", 10, 20),
)

COMPARISON_PORTFOLIOS = (
    ("User allocation", "Set the weight for each market."),
    ("Equal-weight benchmark", "Start with the same weight in each asset."),
    ("Global minimum variance (GMV)", "Choose weights that minimize estimated variance."),
    ("Maximum Sharpe", "Choose weights that maximize estimated excess return per unit of risk."),
)

Month = str | date | pd.Period
WEIGHT_TOLERANCE = 1e-8


@dataclass
class PortfolioComparison:
    weights: pd.DataFrame
    values: pd.DataFrame
    monthly_returns: pd.DataFrame
    metrics: pd.DataFrame
    correlations: pd.DataFrame
    issues: dict[str, str]


def _study_period(
    returns: pd.DataFrame, bounds: tuple[Month, Month], label: str
) -> pd.DataFrame:
    start, end = (pd.Period(bound, freq="M") for bound in bounds)
    if pd.isna(start) or pd.isna(end) or start > end:
        raise ValueError(f"Select a valid {label} period with the start on or before the end.")
    result = returns.loc[start:end]
    if len(result) != end.ordinal - start.ordinal + 1:
        raise ValueError(f"The dataset must cover every month in the {label} period ({start} to {end}).")
    return result


def _minimize_variance(
    covariance: np.ndarray,
    starting_point: np.ndarray,
    coefficients: np.ndarray,
    upper_bound: float | None,
) -> np.ndarray:
    """Solve a variance objective with nonnegative positions and one equality."""
    result = minimize(
        lambda positions: float(positions @ covariance @ positions),
        starting_point,
        jac=lambda positions: 2 * covariance @ positions,
        method="SLSQP",
        bounds=[(0.0, upper_bound)] * len(starting_point),
        constraints={
            "type": "eq",
            "fun": lambda positions: float(coefficients @ positions - 1),
            "jac": lambda positions: coefficients,
        },
        options={"ftol": 1e-12},
    )
    if not result.success or not np.isfinite(result.fun) or not np.isfinite(result.x).all():
        raise ValueError(f"The optimization did not converge to a finite solution ({result.message}).")

    solution = np.clip(result.x, 0, upper_bound)
    if not np.allclose(result.x, solution, atol=WEIGHT_TOLERANCE, rtol=0):
        raise ValueError("The solver returned positions outside the allowed bounds.")
    if abs(float(coefficients @ solution) - 1) > WEIGHT_TOLERANCE:
        raise ValueError("The solver could not satisfy the equality constraint.")
    return solution / solution.sum()


def _maximum_sharpe(covariance: np.ndarray, excess_returns: np.ndarray) -> np.ndarray:
    individual_volatility = np.sqrt(np.diag(covariance))
    has_volatility = individual_volatility > 0
    if not has_volatility.any():
        raise ValueError("All assets have zero estimated volatility, so Sharpe is undefined.")

    best_excess = int(excess_returns.argmax())
    starting_point = np.zeros(len(excess_returns))
    if excess_returns[best_excess] <= 0:
        # With nonpositive excess returns, diversification cannot beat the best
        # individual risk-adjusted return: portfolio volatility is at most the
        # weighted sum of individual volatilities.
        scores = np.full(len(excess_returns), -np.inf)
        scores[has_volatility] = excess_returns[has_volatility] / individual_volatility[has_volatility]
        starting_point[scores.argmax()] = 1
        return starting_point

    # A portfolio with positive excess return can be rescaled to make its excess
    # return fixed. Minimizing variance at that scale maximizes its Sharpe ratio.
    coefficients = excess_returns / excess_returns[best_excess]
    starting_point[best_excess] = 1
    weights = _minimize_variance(covariance, starting_point, coefficients, upper_bound=None)
    if weights @ covariance @ weights <= 10 * np.finfo(float).eps:
        raise ValueError("The maximum-Sharpe solution has zero estimated volatility at numerical precision.")
    return weights


def compare_portfolios(
    returns: pd.DataFrame,
    user_weights: Mapping[str, float],
    estimation_period: tuple[Month, Month],
    evaluation_period: tuple[Month, Month],
    *,
    initial_capital: float = 10_000,
    fee_bps: float = 10,
    annual_risk_free_rate: float = 0,
) -> PortfolioComparison:
    """Compare four portfolios from validated decimal returns and allocation weights.

    Asset columns match the keys in user_weights. Weights and the annual
    risk-free rate are decimals; the purchase fee is in basis points.
    """
    if not isinstance(returns.index, pd.PeriodIndex) or returns.index.freqstr != "M":
        raise ValueError("Returns must use a monthly PeriodIndex. Load the data with read_returns_csv.")
    if not returns.index.is_unique or not returns.index.is_monotonic_increasing:
        raise ValueError("Returns must be sorted by month with one value per asset per month.")
    if len(returns.columns) < 2 or not returns.columns.is_unique or set(user_weights) != set(returns.columns):
        raise ValueError("Provide one weight for every asset, with at least two distinct assets.")
    user_allocation = pd.Series(user_weights, dtype=float).reindex(returns.columns)
    if (
        not np.isfinite(user_allocation).all()
        or not user_allocation.between(0, 1).all()
        or abs(user_allocation.sum() - 1) > WEIGHT_TOLERANCE
    ):
        raise ValueError("Weights must be between 0% and 100% and add up to 100%.")

    if not np.isfinite(initial_capital) or initial_capital <= 0:
        raise ValueError("Starting capital must be a finite amount greater than zero.")
    if not np.isfinite(fee_bps) or fee_bps < 0:
        raise ValueError("The purchase fee must be a finite, nonnegative number of basis points.")
    if not np.isfinite(annual_risk_free_rate) or annual_risk_free_rate <= -1:
        raise ValueError("The annual risk-free rate must be finite and greater than −100%.")

    estimation = _study_period(returns, estimation_period, "estimation")
    evaluation = _study_period(returns, evaluation_period, "evaluation")
    if estimation.index[-1] >= evaluation.index[0]:
        raise ValueError("The estimation period must end before the evaluation period begins.")
    if len(estimation) < 2:
        raise ValueError("The estimation period needs at least two months to calculate covariance.")
    monthly_risk_free_rate = expm1(log1p(annual_risk_free_rate) / 12)

    training = estimation.to_numpy(dtype=float)
    # Center relative to the first observation to preserve exact zero variance
    # for constant return series.
    relative_returns = training - training[0]
    centered = relative_returns - relative_returns.mean(axis=0)
    covariance = centered.T @ centered / (len(training) - 1)
    excess_returns = training.mean(axis=0) - monthly_risk_free_rate
    if not np.isfinite(covariance).all() or not np.isfinite(excess_returns).all():
        raise ValueError("The estimation returns produced non-finite statistics.")
    variance_scale = covariance.diagonal().max()
    if variance_scale > 0:
        covariance = covariance / variance_scale

    names = [name for name, _ in COMPARISON_PORTFOLIOS]
    user_name, benchmark_name, gmv_name, sharpe_name = names
    equal_weights = np.full(len(returns.columns), 1 / len(returns.columns))
    weights = pd.DataFrame(
        {user_name: user_allocation / user_allocation.sum(), benchmark_name: equal_weights},
        index=returns.columns,
    ).reindex(columns=names)
    issues = {}
    try:
        weights[gmv_name] = _minimize_variance(
            covariance, equal_weights, np.ones(len(equal_weights)), upper_bound=1,
        )
    except ValueError as error:
        issues[gmv_name] = str(error)
    try:
        weights[sharpe_name] = _maximum_sharpe(covariance, excess_returns)
    except ValueError as error:
        issues[sharpe_name] = str(error)

    # Buy once. Each asset position grows independently so weights can drift.
    fee_rate = fee_bps / 10_000
    invested = initial_capital / (1 + fee_rate)
    available = weights.dropna(axis="columns")
    growth = (1 + evaluation).cumprod()
    month_end_values = invested * (growth @ available)
    if not np.isfinite(month_end_values.to_numpy()).all():
        raise ValueError("The evaluation returns produced non-finite portfolio values.")
    starting_values = pd.DataFrame(
        initial_capital,
        index=pd.PeriodIndex([evaluation.index[0] - 1], freq="M", name="month"),
        columns=available.columns,
    )
    values = pd.concat([starting_values, month_end_values])
    monthly_returns = values.pct_change(fill_method=None).iloc[1:]
    monthly_volatility = monthly_returns.std(skipna=False, ddof=1)
    monthly_volatility = monthly_volatility.mask(monthly_volatility <= 10 * np.finfo(float).eps, 0)
    mean_excess = monthly_returns.mean(skipna=False) - monthly_risk_free_rate
    ending_values = values.iloc[-1]
    metrics = pd.DataFrame({
        "Ending value (USD)": ending_values,
        "Net return": ending_values / initial_capital - 1,
        "Annualized volatility": monthly_volatility * np.sqrt(12),
        "Annualized Sharpe": mean_excess / monthly_volatility.where(monthly_volatility > 0) * np.sqrt(12),
        "Maximum drawdown": (values / values.cummax() - 1).min(),
        "Purchase fee (USD)": invested * fee_rate,
    }).reindex(names)
    metrics.index.name = "Portfolio"
    return PortfolioComparison(
        weights=weights,
        values=values.reindex(columns=names),
        monthly_returns=monthly_returns.reindex(columns=names),
        metrics=metrics,
        correlations=estimation.corr(),
        issues=issues,
    )
