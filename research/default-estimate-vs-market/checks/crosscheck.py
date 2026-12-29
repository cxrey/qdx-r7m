"""Independent re-calculation of the headline numbers, sharing no code with the .mjs scripts.

python3 research/default-estimate-vs-market/checks/crosscheck.py     (needs numpy)

Re-types the curve and the fee and sizing formulas, uses a different interval method
(group-robust standard error instead of a bootstrap), and compares with data/results.json.
"""
import csv, gzip, io, json, os, sys
from collections import defaultdict
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
DATA = os.environ.get("DATA_DIR", os.path.join(HERE, "..", "data"))
R = json.load(open(os.path.join(DATA, "results.json")))
with gzip.open(os.path.join(DATA, "observations.csv.gz"), "rt") as f:
    rows = list(csv.DictReader(f))

X = [.01, .03, .05, .08, .10, .15, .20, .25, .30, .35, .40, .50, .60, .65, .70, .75, .80, .85, .90, .92, .95, .97, .99]
Y = [-.008, -.018, -.025, -.028, -.027, -.022, -.016, -.010, -.005, -.002, 0, 0, 0, .002, .005, .010, .016, .022, .027, .028, .025, .018, .008]
curve = lambda p: np.clip(np.clip(p, .001, .999) + np.interp(p, X, Y), .001, .999)

bad = 0
def compare(name, mine, theirs, tol):
    global bad
    ok = abs(mine - theirs) <= tol
    bad += not ok
    print(f"{'ok ' if ok else 'BAD'} {name:<46} here {mine:+.6f}   report {theirs:+.6f}")

# Deviation 3: the last trade replaces a midpoint more than 5c away from it
for r in rows:
    mid, last = float(r["price"]), float(r["last_trade"] or "nan")
    r["wide"] = 0 < last < 1 and abs(mid - last) > .05 + 1e-9
    r["mid"], r["price"] = mid, last if r["wide"] else mid

def columns(period, anchor, voids=False, keep=lambda r: True):
    s = [r for r in rows if r["period"] == period and r["anchor"] == anchor and (voids or r["outcome"] != "0.5") and keep(r)]
    c = {k: np.array([float(r[k]) for r in s]) for k in ("h", "price", "outcome")}
    c["group"] = np.array([r["group"] for r in s]); c["rows"] = s
    return c

def weights(h, g):
    n, G = defaultdict(int), defaultdict(set)
    for a, b in zip(h, g): n[a, b] += 1; G[a].add(b)
    return np.array([1 / (n[a, b] * len(G[a])) for a, b in zip(h, g)])

def ratio(num, den, g):
    """Weighted ratio with a group-robust standard error (linearised)."""
    est = num.sum() / den.sum()
    _, idx = np.unique(g, return_inverse=True)
    u = np.bincount(idx, weights=(num - est * den) / den.sum())
    return est, np.sqrt((u ** 2).sum() * len(u) / (len(u) - 1)), len(u)

two_way = lambda r: r["half_spread"] != ""
for label, anchor, key, keep, at in (("scheduled end", "end", "primary", lambda r: True, "price"), ("actual close", "closed", "actualClose", lambda r: True, "price"),
                                     ("scheduled end, trading", "end", "primaryTraded", two_way, "price"), ("actual close, trading", "closed", "actualCloseTraded", two_way, "price"),
                                     ("as registered", "end", "registered", lambda r: True, "mid")):
    c = columns("test", anchor, keep=keep); p, y = np.array([r[at] for r in c["rows"]]), c["outcome"]
    e = np.clip(curve(p), .01, .99)
    w = weights(c["h"], c["group"])
    d, se, G = ratio(w * ((p - y) ** 2 - (e - y) ** 2), w, c["group"])
    k, sek, _ = ratio(w * (e - p) * (y - p), w * (e - p) ** 2, c["group"])
    t = (R[key]["primary"] if key == "registered" else R[key])["pooled"]
    compare(f"{label}: groups", G, t["groups"], 0)
    compare(f"{label}: squared-error gain", d, t["dBrier"]["est"], 1e-7)
    compare(f"{label}:   interval low", d - 1.96 * se, t["dBrier"]["lo"], .25 * se)
    compare(f"{label}:   interval high", d + 1.96 * se, t["dBrier"]["hi"], .25 * se)
    compare(f"{label}: share of correction k", k, t["k"]["est"], 1e-4)
    compare(f"{label}:   interval low", k - 1.96 * sek, t["k"]["lo"], .25 * sek)
    compare(f"{label}:   interval high", k + 1.96 * sek, t["k"]["hi"], .25 * sek)
    compare(f"{label}: identity gain = (2k-1) x claimed", (2 * k - 1) * t["claimedGain"], d, 1e-6)

# Bets with no costs, from the published Kelly formulas: f = (e - c)/(1 - c); an eighth of it
# under 2 points of edge, a quarter from 2 points; none under 0.5 points or $5.
for label, anchor, key in (("scheduled end", "end", "betting"), ("actual close", "closed", "bettingClose")):
    c = columns("test", anchor, voids=True, keep=lambda r: not r["wide"]); p, y = c["price"], c["outcome"]
    fav, win = np.where(p >= .5, p, 1 - p), np.where(p >= .5, y, 1 - y)
    # the app buys the side with the larger edge before the 1-99% clamp
    ey, en = curve(p) - p, curve(1 - p) - (1 - p)
    side_yes = ey > en
    price = np.where(side_yes, p, 1 - p); win = np.where(side_yes, y, 1 - y)
    est = np.clip(curve(price), .01, .99)
    gap = np.round((est - price) * 100, 9)
    frac = np.where(gap < 2, .125, .25) * (est - price) / (1 - price)
    stake = np.minimum(1000 * frac, 200)
    m = (ey != en) & (gap >= .5) & (stake >= 5)
    g, h = c["group"][m], c["h"][m]
    w = weights(h, g)
    profit = stake[m] * (win[m] / price[m] - 1)
    roi, se, _ = ratio(w * profit, w * stake[m], g)
    t = R[key]["noCosts"]["pooled"]
    compare(f"{label}: no-cost bets, count", m.sum(), t["bets"], 0)
    compare(f"{label}: no-cost bets, return", roi, t["roi"]["est"], 2e-5)
    compare(f"{label}:   interval low", roi - 1.96 * se, t["roi"]["lo"], .25 * se)
    compare(f"{label}:   interval high", roi + 1.96 * se, t["roi"]["hi"], .25 * se)

print("all agree" if not bad else f"{bad} DISAGREE")
sys.exit(bool(bad))
