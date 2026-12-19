"""Build the Kyoto walking graph and name index with Python 3.9+.

Run from repository root: python3 tools/build-kyoto.py /tmp/kyoto-osm
Reads or downloads three public Overpass extracts in the given cache directory.
Source data © OpenStreetMap contributors. Derived databases under ODbL 1.0.
"""
import gzip
import json
import math
from pathlib import Path
import sys
import unicodedata
from urllib.parse import urlencode
from urllib.request import Request, urlopen
from xml.etree import ElementTree as ET

SOURCE = "https://ovp.dresel.systems/api-as/interpreter"
OUT = Path("apps/web/public/data")
LICENSE = "© OpenStreetMap contributors · https://www.openstreetmap.org/copyright · ODbL 1.0"
GRAPH = """[out:xml][timeout:150][bbox:34.959,135.654,35.045,135.803];
way["highway"~"^(footway|path|pedestrian|steps|residential|living_street|tertiary|tertiary_link|secondary|secondary_link|primary|primary_link|service|unclassified|cycleway|track|road)$"]["oneway:foot"!~"^(yes|1|true|-1)$"]["area"!="yes"]["access"!~"^(no|private|military|customers)$"]["foot"!~"^(no|private)$"];
(._;>;);out skel qt;"""
ATTRACTIONS = """[out:json][timeout:180][bbox:34.959,135.654,35.045,135.803];
(nwr["name:en"]["tourism"~"^(attraction|zoo|museum|viewpoint|gallery|theme_park|aquarium|artwork|hotel|hostel)$"];
nwr["name:en"]["amenity"~"^(place_of_worship|theatre|marketplace|restaurant|cafe|bar)$"];
nwr["name:en"]["leisure"~"^(garden|park)$"];
nwr["name:en"]["railway"="station"];
nwr["name:en"]["historic"];
nwr["name"~"祇園会館|ギオンコーナー|方丈|ほうじょう|本坊庭園|東福寺本坊|野本|のもと|ノモト"];
);out tags center qt;"""
LANDMARKS = """[out:json][timeout:90][bbox:34.945,135.646,35.063,135.813];
(nwr["name"~"先斗町|三年坂|産寧坂|竹林|大河内|東福寺|のもとや|乃もとや|eX|イクス|固本|錦市場|名物|祇園甲部|哲学の道|寺町|三条大橋|伏見稲荷|清水寺|高台寺|天龍寺|岩田山|モンキー|八坂の塔|法観寺|南禅寺|嵐山|祇園コーナー"];
);out tags center qt;"""

# Alternate names and specific entrances for large sites. The IDs identify OSM
# objects. The coordinates always come from the same extract as the other POIs.
ALIASES = {
    "n267316272": ["Kyoto Station", "Kyoto Station Building", "京都駅"],
    "w899425893": ["Fushimi Inari", "Fushimi Inari Taisha", "Fushimi Inari Shrine", "伏見稲荷大社"],
    "n7234596750": ["Tofukuji Hojo Garden", "Tofukuji Hojo", "Tofukuji Hasso Garden"],
    "w772134672": ["Nishiki Market", "Nishiki Ichiba", "錦市場"],
    "w336641107": ["Kiyomizu-dera", "Kiyomizu Temple"],
    "w179116810": ["Sannenzaka", "Sanneizaka", "Sannenzaka Slope", "産寧坂", "三年坂"],
    "n6222364180": ["Kodaiji Garden", "Kodaiji Gardens"],
    "w481603641": ["Teramachi Shopping Arcade", "Teramachi Arcade", "Teramachi Shopping Street"],
    "w571549175": ["Sanjo Ohashi Bridge", "Sanjo Ohashi", "Sanjo Bridge", "三条大橋"],
    "n13751633772": ["Arashiyama Bamboo Grove", "Arashiyama Bamboo Forest", "Bamboo Grove", "竹林の道"],
    "w677236682": ["Okochi Sanso", "Okochi Sanso Garden", "Okochi Sanso Villa", "大河内山荘"],
    "n4319035293": ["eX cafe Kyoto Arashiyama", "eX Cafe Arashiyama", "イクスカフェ 嵐山本店"],
    "w409723494": ["Tenryuji", "Tenryuji Garden", "Tenryuji Temple", "天龍寺"],
    "w1343714212": ["Iwatayama Monkey Park", "Monkey Park Iwatayama", "Arashiyama Monkey Park"],
    "w371717416": ["Yasaka Pagoda", "Yasaka no To", "八坂の塔"],
    "w542888416": ["Pontocho", "Pontocho Alley", "先斗町通"],
    "w190875728": ["Philosopher’s Path", "Philosopher's Walk", "Tetsugaku no Michi", "哲学の道"],
    "w98115917": ["Golden Pavilion", "Temple of the Golden Pavilion"],
    "w105817561": ["Ginkakuji", "Silver Pavilion", "Temple of the Silver Pavilion"],
    "w519319727": ["Togetsukyo Bridge"],
}


def extract(cache, name, query):
    path = cache / ("kyoto-" + name)
    if not path.exists():
        req = Request(SOURCE + "?" + urlencode({"data": query}), headers={"User-Agent": "TravelPages/1.0"})
        with urlopen(req, timeout=300) as response:
            path.write_bytes(response.read())
    return path


def key(text):
    return "".join(c for c in unicodedata.normalize("NFKD", text.lower()) if c.isalnum())


def names(attractions, landmarks):
    records = {}
    index = {}
    conflicts = set()
    for file in (attractions, landmarks):
        data = json.loads(file.read_bytes())
        if "remark" in data:
            raise ValueError(data["remark"])
        for item in data["elements"]:
            center = item.get("center", item)
            point = [round(center["lon"], 6), round(center["lat"], 6)]
            records[item["type"][0] + str(item["id"])] = point
            if file == landmarks:
                continue
            tags = item["tags"]
            if not tags.get("name:en"):
                continue
            for k in ("name:en", "name", "name:ja-Latn"):
                label = tags.get(k, "")
                # Avoid bare station names e.g. Kyoto, district stops and generic halls.
                if tags.get("railway") == "station":
                    label = label + " Station" if label and k == "name:en" else ""
                token = key(label)
                if len(token) < 3 or token in {"kyoto", "japan", "mainhall", "garden", "park", "cafe", "museum"}:
                    continue
                if token in index and math.dist(index[token], point) > 0.0015:
                    conflicts.add(token)
                index[token] = point
    for token in conflicts:
        del index[token]
    for osm_id, aliases in ALIASES.items():
        for alias in aliases:
            index[key(alias)] = records[osm_id]
    return {"license": LICENSE, "places": index,
            "landmarks": [key(alias) for aliases in ALIASES.values() for alias in aliases]}


def streets(file):
    points, edges = {}, {}
    for _, element in ET.iterparse(file):
        if element.tag == "node":
            node = element.get("id")
            points[node] = [round(float(element.get(c)) * 1_000_000) for c in ("lon", "lat")]
            element.clear()
        if element.tag == "way":
            nodes = [ref.get("ref") for ref in element.findall("nd")]
            for a, b in zip(nodes, nodes[1:]):
                edges.setdefault(a, set()).add(b)
                edges.setdefault(b, set()).add(a)
            element.clear()
        if element.tag == "remark":
            raise ValueError(element.text)

    # Snap only to the largest connected pedestrian network, excluding isolated
    # interior paths, stairs, small islands and paths with unmapped entrances.
    seen, largest = set(), set()
    for first in edges:
        if first in seen:
            continue
        component, stack = {first}, [first]
        while stack:
            for neighbor in edges[stack.pop()] - component:
                component.add(neighbor)
                stack.append(neighbor)
        seen.update(component)
        if len(component) > len(largest):
            largest = component
    if len(largest) < 50_000:
        raise ValueError("Incomplete street network")
    nodes = [n for n in points if n in largest]
    ids = {n: i for i, n in enumerate(nodes)}
    # Flat coordinates and adjacency lists in geographically local order.
    return {
        "license": LICENSE,
        "xy": [c for n in nodes for c in points[n]],
        "degree": [len(edges[n]) for n in nodes],
        "links": [ids[m] - ids[n] for n in nodes for m in sorted(edges[n])],
    }


if __name__ == "__main__":
    cache = Path(sys.argv[1])
    cache.mkdir(exist_ok=True, parents=True)
    OUT.mkdir(exist_ok=True, parents=True)
    db = names(extract(cache, "attractions.json", ATTRACTIONS), extract(cache, "landmarks.json", LANDMARKS))
    (OUT / "kyoto-places.json").write_text(json.dumps(db, ensure_ascii=False, sort_keys=True, separators=(",", ":")))
    graph = streets(extract(cache, "graph.osm", GRAPH))
    encoded = json.dumps(graph, separators=(",", ":")).encode()
    (OUT / "kyoto-walk.json.gz").write_bytes(gzip.compress(encoded, mtime=0))
    print(len(db["places"]), "place names,", len(graph["degree"]), "vertices,", len(graph["links"]) // 2, "edges")
