#!/usr/bin/env python3
"""Build data/airport-tz.json: IANA time zone for every airport in data/airports.json.

Needs: pip install timezonefinder   (build-time only; the app ships just the JSON).
Format: {"zones": ["America/Edmonton", ...], "tz": {"CYEG": 0, ...}}  (index into zones).
"""
import json, os
from timezonefinder import TimezoneFinder

ROOT = os.path.join(os.path.dirname(__file__), "..")
db = json.load(open(os.path.join(ROOT, "data", "airports.json")))
tf = TimezoneFinder()
zones, idx, tz = [], {}, {}
for a in db["airports"]:
    if not a.get("lat") and not a.get("lon"):
        continue
    z = tf.timezone_at(lat=a["lat"], lng=a["lon"]) or tf.closest_timezone_at(lat=a["lat"], lng=a["lon"], delta_degree=2)
    if not z:
        continue
    if z not in idx:
        idx[z] = len(zones)
        zones.append(z)
    tz[a["icao"]] = idx[z]
out = os.path.join(ROOT, "data", "airport-tz.json")
json.dump({"zones": zones, "tz": tz}, open(out, "w"), separators=(",", ":"))
print("zones", len(zones), "airports", len(tz), "of", len(db["airports"]), "->", out)
