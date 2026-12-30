#!/usr/bin/python3
"""Escribe en /data/meteo/avisos.json los avisos oficiales de AEMET (Meteoalerta)
que afectan a Cerdanyola del Vallès.

AEMET publica un único paquete (tar de ficheros CAP) con los avisos de toda
España; aquí se queda solo con los que incluyen el punto de la estación.
La clave de AEMET OpenData se lee de ~/.config/meteo/aemet.key y no se escribe
en ningún sitio.

Si la descarga falla no se toca el fichero anterior: la web descarta los datos
con más de 3 h, para no confundir "no lo sabemos" con "no hay avisos".

Se ejecuta por cron cada 10 minutos. Uso: fetch_avisos.py [fichero_de_salida]
"""

import io
import json
import os
import sys
import tarfile
import tempfile
import xml.etree.ElementTree as ET
from datetime import datetime, timedelta, timezone
from urllib.request import Request, urlopen

OUT = "/data/meteo/avisos.json"
KEY_FILE = os.path.expanduser("~/.config/meteo/aemet.key")
LAT, LON = 41.4911, 2.1401
INDEX = "https://opendata.aemet.es/opendata/api/avisos_cap/ultimoelaborado/area/esp"
OFFICIAL = "https://www.aemet.es/es/eltiempo/prediccion/avisos"
UA = {"User-Agent": "meteo.dob-world.com avisos", "Accept": "application/json"}
NS = {"c": "urn:oasis:names:tc:emergency:cap:1.2"}
LEVELS = {"amarillo": "yellow", "naranja": "orange", "rojo": "red"}  # verde = sin aviso
RANK = {"red": 3, "orange": 2, "yellow": 1}
KINDS = {
    "VI": "Viento", "PR": "Lluvia", "NE": "Nevadas", "TO": "Tormentas", "NI": "Niebla",
    "CO": "Fenómenos costeros", "AT": "Temperaturas máximas", "BT": "Temperaturas mínimas",
    "VS": "Polvo en suspensión", "DH": "Deshielo", "GA": "Galernas", "AL": "Aludes", "RI": "Rissagas",
}


def log(msg):
    print(f"{datetime.now().isoformat(timespec='seconds')} {msg}", flush=True)


def get(url, headers=None):
    with urlopen(Request(url, headers={**UA, **(headers or {})}), timeout=40) as r:
        return r.read()


def decode(raw):
    try:
        return raw.decode("utf-8")
    except UnicodeDecodeError:
        return raw.decode("iso-8859-15")


def inside(lat, lon, ring):
    hit = False
    for (ay, ax), (by, bx) in zip(ring, ring[-1:] + ring[:-1]):
        if (ay > lat) != (by > lat) and lon < (bx - ax) * (lat - ay) / (by - ay) + ax:
            hit = not hit
    return hit


def text(node, path):
    return (node.findtext(path, "", NS) or "").strip()


def parse_cap(xml):
    """Devuelve el aviso si es real, está vigente como mensaje y cubre la estación; si no, None."""
    root = ET.fromstring(xml)
    if text(root, "c:status") != "Actual" or text(root, "c:msgType") == "Cancel":
        return None
    info = next((i for i in root.findall("c:info", NS) if text(i, "c:language").startswith("es")), None)
    if info is None or text(info, "c:responseType") == "AllClear":
        return None
    params = {text(p, "c:valueName"): text(p, "c:value") for p in info.findall("c:parameter", NS)}
    level = LEVELS.get(params.get("AEMET-Meteoalerta nivel", ""))
    if not level:
        return None
    rings = [[tuple(map(float, p.split(","))) for p in (poly.text or "").split()]
             for poly in info.findall("c:area/c:polygon", NS)]
    if not any(len(r) > 2 and inside(LAT, LON, r) for r in rings):
        return None
    codes = {text(c, "c:valueName"): text(c, "c:value") for c in info.findall("c:eventCode", NS)}
    code = (codes.get("AEMET-Meteoalerta fenomeno") or params.get("AEMET-Meteoalerta fenomeno", "")).split(";")[0]
    return {
        "level": level,
        "kind": KINDS.get(code) or text(info, "c:event"),
        "description": text(info, "c:description"),
        "instruction": text(info, "c:instruction"),
        "start": text(info, "c:onset") or text(info, "c:effective"),
        "end": text(info, "c:expires"),
    }


def download(key):
    index = json.loads(decode(get(INDEX, {"api_key": key})))
    if index.get("estado") == 404:  # no hay ningún boletín de avisos en vigor
        return []
    if not index.get("datos"):
        raise RuntimeError(f"AEMET estado {index.get('estado')}")
    with tarfile.open(fileobj=io.BytesIO(get(index["datos"])), mode="r:*") as tar:
        # Se leen en memoria: nada del paquete se extrae al disco
        return [tar.extractfile(m).read() for m in tar if m.isfile()]


def current(files, now):
    found, seen = [], set()
    for xml in files:
        try:
            w = parse_cap(xml)
            if not w:
                continue
            start, end = datetime.fromisoformat(w["start"]), datetime.fromisoformat(w["end"])
        except (ET.ParseError, ValueError) as e:
            log(f"aviso ilegible: {e}")
            continue
        k = (w["level"], w["kind"], w["start"], w["end"])
        if end > now and start < now + timedelta(days=7) and k not in seen:
            seen.add(k)
            found.append(w)
    found.sort(key=lambda w: (-RANK[w["level"]], datetime.fromisoformat(w["start"])))
    return found[:8]


def main():
    out = sys.argv[1] if len(sys.argv) > 1 else OUT
    try:
        with open(KEY_FILE, encoding="utf-8") as f:
            key = f.read().strip().split("=")[-1].strip("\"' ")
        files = download(key)
        now = datetime.now(timezone.utc)
        warnings = current(files, now)
    except Exception as e:  # sin traza: la URL o las cabeceras no deben acabar en el log
        log(f"avisos AEMET: {type(e).__name__}: {e}")
        return 1
    data = {
        "updated": datetime.now().astimezone().isoformat(timespec="seconds"),
        "source": "AEMET",
        "url": OFFICIAL,
        "warnings": warnings,
    }
    fd, tmp = tempfile.mkstemp(dir=os.path.dirname(os.path.abspath(out)), suffix=".tmp")
    with os.fdopen(fd, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, separators=(",", ":"))
    os.chmod(tmp, 0o644)
    os.replace(tmp, out)
    log(f"ok: {len(files)} boletines, {len(warnings)} avisos para Cerdanyola")
    return 0


if __name__ == "__main__":
    sys.exit(main())
