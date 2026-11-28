"""Load and validate monthly return data for the analysis."""

import csv
from datetime import date
from io import BytesIO, StringIO
from pathlib import Path
from xml.etree.ElementTree import ParseError
from zipfile import BadZipFile

import numpy as np
import pandas as pd

SAMPLE_RETURNS_PATH = Path(__file__).resolve().parent / "data" / "sample_returns.csv"
DEMO_PERIODS = (
    ("Estimation", date(1991, 1, 1), date(2005, 12, 1)),
    ("Evaluation", date(2006, 1, 1), date(2013, 12, 1)),
)


def _validate_header(columns: list[str], file_type: str) -> None:
    if len(columns) < 3 or columns[0] != "month":
        raise ValueError(f"The {file_type} needs a first column named 'month' and at least two asset columns.")
    if "" in columns:
        raise ValueError(f"The {file_type} header contains an empty column name.")
    if len(set(columns)) != len(columns):
        duplicate = next(column for column in columns if columns.count(column) > 1)
        raise ValueError(f"The {file_type} header repeats the column '{duplicate}'.")


def _read_csv_fields(text: str) -> tuple[pd.DataFrame, list[int]]:
    """Check raw headings and row widths before pandas parses the values."""
    reader = csv.reader(StringIO(text, newline=""), strict=True)
    try:
        header = next((row for row in reader if row), [])
        columns = [field.strip() for field in header]
        _validate_header(columns, "CSV")

        lines = []
        for row in reader:
            if not row:
                continue
            if len(row) != len(columns):
                raise ValueError(
                    f"CSV line {reader.line_num} has {len(row)} fields. "
                    f"The header has {len(columns)} columns."
                )
            if not row[0].strip():
                raise ValueError(f"CSV line {reader.line_num} is missing a month. Use YYYY-MM.")
            lines.append(reader.line_num)
    except csv.Error as error:
        raise ValueError(f"Invalid CSV near line {reader.line_num}: {error}.") from error

    if not lines:
        raise ValueError("The CSV header is present, but the file has no monthly returns.")
    try:
        fields = pd.read_csv(
            StringIO(text, newline=""), header=0, names=columns, dtype=str, keep_default_na=False,
            engine="python",
        )
    except pd.errors.ParserError as error:
        raise ValueError(f"Unable to parse the CSV: {error}.") from error

    return fields.apply(lambda column: column.str.strip()), lines


def read_returns_csv(content: bytes) -> pd.DataFrame:
    """Return decimal asset returns indexed by consecutive calendar months."""
    try:
        text = content.decode("utf-8-sig")
    except UnicodeDecodeError as error:
        raise ValueError("Save the returns file as a UTF-8 CSV and upload it again.") from error

    fields, lines = _read_csv_fields(text)
    return _validate_returns(fields, lines, "CSV line")


def _excel_fields(worksheet) -> tuple[pd.DataFrame, list[int]]:
    numbered_rows = enumerate(worksheet.iter_rows(values_only=True), start=1)
    text_rows = (
        (number, ["" if value is None else str(value).strip() for value in row], row)
        for number, row in numbered_rows
    )
    data_rows = ((number, text, values) for number, text, values in text_rows if any(text))
    _, columns, _ = next(data_rows, (0, [], ()))
    while columns and columns[-1] == "":
        columns.pop()
    _validate_header(columns, "Excel")

    records, lines = [], []
    for number, row, values in data_rows:
        if any(row[len(columns):]):
            raise ValueError(f"Excel row {number} has data beyond the named columns.")
        if not row[0]:
            raise ValueError(f"Excel row {number} is missing a month. Use YYYY-MM.")
        month = values[0]
        if isinstance(month, date):
            row[0] = f"{month.year:04d}-{month.month:02d}"
        records.append(row[:len(columns)])
        lines.append(number)
    if not records:
        raise ValueError("The Excel header is present, but the sheet has no monthly returns.")
    return pd.DataFrame(records, columns=columns, dtype=str), lines


def read_returns_xlsx(content: bytes) -> pd.DataFrame:
    """Read a Returns worksheet or the first worksheet when Returns is absent."""
    from defusedxml.common import DefusedXmlException
    from openpyxl import load_workbook
    from openpyxl.utils.exceptions import InvalidFileException

    unreadable = "Unable to read the Excel workbook. Upload a valid .xlsx file."
    with BytesIO(content) as stream:
        try:
            workbook = load_workbook(stream, read_only=True, data_only=True, keep_links=False)
        except (BadZipFile, InvalidFileException, KeyError, IndexError, OSError, ParseError, ValueError) as error:
            raise ValueError(unreadable) from error
        try:
            if not workbook.worksheets:
                raise ValueError("The Excel workbook has no data worksheets.")
            sheet = next(
                (item for item in workbook.worksheets if item.title.casefold() == "returns"),
                workbook.worksheets[0],
            )
            fields, lines = _excel_fields(sheet)
        except (BadZipFile, KeyError, IndexError, OSError, ParseError, DefusedXmlException) as error:
            raise ValueError(unreadable) from error
        finally:
            workbook.close()
    return _validate_returns(fields, lines, "Excel row")


def read_returns_file(content: bytes, filename: str) -> pd.DataFrame:
    suffix = Path(filename).suffix.lower()
    if suffix == ".csv":
        return read_returns_csv(content)
    if suffix == ".xlsx":
        return read_returns_xlsx(content)
    raise ValueError("Upload a monthly returns file in .csv or .xlsx format.")


def _validate_returns(fields: pd.DataFrame, lines: list[int], row_label: str) -> pd.DataFrame:
    months = fields.pop("month")
    invalid_months = ~months.str.fullmatch(r"(?!0000)[0-9]{4}-(0[1-9]|1[0-2])")
    if invalid_months.any():
        row = int(invalid_months.idxmax())
        raise ValueError(f"{row_label} {lines[row]} has an invalid month. Use YYYY-MM, such as 2006-01.")
    repeated = months.duplicated()
    if repeated.any():
        row = int(repeated.idxmax())
        raise ValueError(f"{row_label} {lines[row]} repeats the month {months.iloc[row]}.")

    returns = fields.apply(pd.to_numeric, errors="coerce").astype(float)
    numeric_values = returns.to_numpy()
    invalid = ~np.isfinite(numeric_values) | (numeric_values < -1)
    if invalid.any():
        row, column = np.argwhere(invalid)[0]
        label = f"{row_label} {lines[row]}, column '{fields.columns[column]}'"
        if fields.iat[row, column] == "":
            detail = "has a blank return"
        elif returns.iat[row, column] < -1 and np.isfinite(returns.iat[row, column]):
            detail = "has a return below −100%"
        else:
            detail = "needs a finite decimal return, such as 0.015 for 1.5%"
        raise ValueError(f"{label} {detail}.")

    returns.index = pd.PeriodIndex(months, freq="M", name="month")
    returns = returns.sort_index()
    expected = pd.period_range(returns.index[0], returns.index[-1], freq="M")
    missing = expected.difference(returns.index)
    if len(missing):
        raise ValueError(f"The month column is missing {missing[0]}. Include every month in the range.")
    return returns
