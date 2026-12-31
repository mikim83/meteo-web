#!/usr/bin/python3
"""Compara los pronósticos apuntados por fetch_forecast.py con lo que midió la estación.

Uso:  scripts/verify_forecast.py
Por fuente y días de antelación muestra el error medio y el sesgo (positivo: pronostica de más).
Solo entran días ya terminados; con menos de 2-3 semanas de datos las cifras dicen poco.
"""

import csv
import json
import os
from datetime import date

BASE = "/data/meteo/"
HISTORY = os.path.expanduser("~/.local/share/meteo/pronosticos.csv")


def observed():
    obs, years = {}, set()
    with open(HISTORY, encoding="utf-8") as f:
        years = {row["dia"][:4] for row in csv.DictReader(f)}
    for year in years:
        try:
            with open(f"{BASE}historico_{year}.json", encoding="utf-8") as f:
                data = json.load(f)
        except FileNotFoundError:
            continue
        for d in data["days"] if isinstance(data, dict) else data:
            if d["date"] < date.today().isoformat() and d.get("tmin") is not None and d.get("tmax") is not None:
                obs[d["date"]] = (d["tmin"], d["tmax"])
    return obs


def main():
    if not os.path.exists(HISTORY):
        print("Todavía no hay pronósticos apuntados.")
        return
    obs, errors = observed(), {}
    with open(HISTORY, encoding="utf-8") as f:
        for row in csv.DictReader(f):
            if row["dia"] in obs:
                tmin, tmax = obs[row["dia"]]
                e = errors.setdefault((int(row["antelacion"]), row["fuente"]), [])
                e.append((float(row["tmin"]) - tmin, float(row["tmax"]) - tmax))
    if not errors:
        print("Aún no ha terminado ningún día pronosticado.")
        return
    print("antelación  fuente      días  mín: error  sesgo   máx: error  sesgo")
    for (lead, source), e in sorted(errors.items()):
        stats = []
        for i in (0, 1):
            v = [x[i] for x in e]
            stats += [sum(map(abs, v)) / len(v), sum(v) / len(v)]
        print(f"{lead:>6} d    {source:<10}{len(e):>6}{stats[0]:>13.1f}{stats[1]:>+7.1f}{stats[2]:>13.1f}{stats[3]:>+7.1f}")


if __name__ == "__main__":
    main()
