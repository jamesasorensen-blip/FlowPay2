"""Build the guest vehicle catalog from the FuelEconomy.gov vehicles.csv ZIP."""
import argparse
import csv
import gzip
import io
import json
import zipfile
from pathlib import Path

FUEL = {"Regular Gasoline": "Regular", "Midgrade Gasoline": "Midgrade",
        "Premium Gasoline": "Premium", "Diesel": "Diesel"}


def build_catalog(source):
    catalog = {}
    with zipfile.ZipFile(source) as archive, archive.open("vehicles.csv") as data:
        for row in csv.DictReader(io.TextIOWrapper(data, encoding="utf-8-sig")):
            grade = FUEL.get(row["fuelType1"])
            if not grade:
                continue
            mpg = [int(row[field]) for field in ("city08", "highway08", "comb08")]
            if min(mpg) <= 0:
                continue
            engine = " / ".join(part for part in (
                f'{row["displ"]} L' if row["displ"] else "",
                f'{row["cylinders"]} cyl' if row["cylinders"] else "",
                row["eng_dscr"], row["atvType"], row["drive"], row["trany"]) if part)
            make = catalog.setdefault(row["year"], {}).setdefault(row["make"], {})
            variants = make.setdefault(row["model"], [])
            entry = [row["id"], row["VClass"], engine, grade, *mpg, row["model"], row["baseModel"]]
            if not any(variant[1:] == entry[1:] for variant in variants):
                variants.append(entry)
    if len(catalog) < 40:
        raise ValueError("Expected the all-model-years FuelEconomy.gov dataset")
    return catalog


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path)
    args = parser.parse_args()
    output = Path(__file__).with_name("guest-vehicle-catalog.json.gz")
    payload = json.dumps(build_catalog(args.source), separators=(",", ":"), ensure_ascii=False)
    output.write_bytes(gzip.compress(payload.encode(), mtime=0))
