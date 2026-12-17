#!/usr/bin/env python3
"""Works out which towns are suburbs of the big cities in tools/snap-cities.txt, so the
page can show a check-in from Clifton Hill, Australia as Melbourne, Australia. Writes
mockup/map/snap.js. Run after tools/build-map-data.py, as it reads mockup/map/towns/.

Usage: python3 -I tools/build-snap.py <ne_10m_urban_areas.geojson> <cities500.txt>

Sources:
  Built-up areas: Natural Earth (public domain)
    https://github.com/nvkelso/natural-earth-vector/blob/master/geojson/ne_10m_urban_areas.geojson
  Town populations: GeoNames (CC BY 4.0, https://www.geonames.org)
    https://download.geonames.org/export/dump/cities500.zip

A town snaps to a listed city when it lies in the same built-up area as the city's centre
and within that city's maximum distance, and is in one of the city's own areas (GeoNames
admin2: the council area in the UK, the county in the US), so Brixton becomes London but
Sale, beside Manchester, stays Sale. Where a city's areas are too small for that (an
Australian city is many council areas), a population is set instead: towns under it snap
and towns over it keep their names. Places GeoNames has no area for (districts, parks)
snap on the built-up area and distance alone. Lines starting + or - in the list
force a town to snap or stop it. Where two cities qualify, the nearer wins.
"""
import json
import math
import os
import re
import sys
import unicodedata

HERE = os.path.dirname(os.path.abspath(__file__))
MAP = os.path.join(HERE, '..', 'mockup', 'map')
DEFAULT_KM = 40
DEFAULT_KEEP = 0


def plain(text):
    """Must match plain() in grid.html."""
    text = re.sub('[̀-ͯ]', '', unicodedata.normalize('NFD', text)).replace('’', "'")
    return re.sub(r'\bst\.? ', 'saint ', text.strip().lower().replace('&', 'and'))


def cities():
    out, force, never = [], {}, set()
    with open(os.path.join(HERE, 'snap-cities.txt'), encoding='utf-8') as f:
        for line in f:
            line = line.split('#')[0].strip()
            if not line:
                continue
            sign = line[0] if line[0] in '+-' else ''
            parts = [p.strip() for p in line.lstrip('+-').split('|')] + ['', '', '', '']
            if sign == '+':
                force[(parts[0], plain(parts[1]))] = parts[2]
            elif sign == '-':
                never.add((parts[0], plain(parts[1])))
            else:
                out.append({'code': parts[0], 'key': plain(parts[1]), 'show': parts[2] or parts[1],
                            'km': float(parts[3]) if parts[3] else DEFAULT_KM,
                            'keep': int(parts[4]) if parts[4] else DEFAULT_KEEP,
                            'admin': parts[5].split()})
    return out, force, never


def towns(code):
    with open(os.path.join(MAP, 'towns', code + '.js'), encoding='utf-8') as f:
        text = f.read()
    return json.loads(text[text.index('=', text.index(']')) + 1:].rstrip().rstrip(';'))


def populations(path):
    """(country, town) to (population, admin2), the biggest town of each name."""
    out = {}
    with open(path, encoding='utf-8') as f:
        for line in f:
            col = line.rstrip('\n').split('\t')
            pop = int(col[14] or 0)
            for name in {plain(col[1]), plain(col[2])}:
                if out.get((col[8], name), (-1,))[0] < pop:
                    out[(col[8], name)] = (pop, col[11])
    return out


def areas(path):
    """Each built-up area as a list of outer rings of (lon, lat), with a bounding box."""
    with open(path, encoding='utf-8') as f:
        data = json.load(f)
    out = []
    for feature in data['features']:
        geometry = feature['geometry']
        polygons = [geometry['coordinates']] if geometry['type'] == 'Polygon' else geometry['coordinates']
        for polygon in polygons:
            ring = polygon[0]
            lons = [p[0] for p in ring]
            lats = [p[1] for p in ring]
            out.append((min(lons), min(lats), max(lons), max(lats), ring))
    return out


def inside(lon, lat, ring):
    hit = False
    j = len(ring) - 1
    for i in range(len(ring)):
        xi, yi = ring[i][0], ring[i][1]
        xj, yj = ring[j][0], ring[j][1]
        if (yi > lat) != (yj > lat) and lon < (xj - xi) * (lat - yi) / (yj - yi) + xi:
            hit = not hit
        j = i
    return hit


def area_of(lon, lat, all_areas):
    for a in all_areas:
        if a[0] <= lon <= a[2] and a[1] <= lat <= a[3] and inside(lon, lat, a[4]):
            return a
    return None


def joined_area(lat, lon, radius_km, all_areas, gap_km=1.5):
    """The built-up areas joined to the one at (lat, lon), within radius_km of it. Areas
    less than gap_km apart count as joined, as rivers split some cities (Manhattan from
    Brooklyn, across the East River)."""
    start = area_of(lon, lat, all_areas)
    if not start:
        return []
    pad_lat = radius_km / 111.0
    pad_lon = pad_lat / max(0.2, math.cos(math.radians(lat)))
    near = [a for a in all_areas if a[0] <= lon + pad_lon and a[2] >= lon - pad_lon
            and a[1] <= lat + pad_lat and a[3] >= lat - pad_lat]
    cell = gap_km / 111.0
    def cells(a):
        return {(int(p[0] / cell * math.cos(math.radians(lat))), int(p[1] / cell)) for p in a[4]}
    grids = {id(a): cells(a) for a in near}
    joined, todo, seen = [start], [start], {id(start)}
    while todo:
        here = grids[id(todo.pop())]
        reach = {(x + dx, y + dy) for x, y in here for dx in (-1, 0, 1) for dy in (-1, 0, 1)}
        for a in near:
            if id(a) not in seen and not reach.isdisjoint(grids[id(a)]):
                seen.add(id(a))
                joined.append(a)
                todo.append(a)
    return joined


def km(a, b):
    p1, p2 = math.radians(a[0]), math.radians(b[0])
    dp, dl = p2 - p1, math.radians(b[1] - a[1])
    h = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 12742 * math.asin(math.sqrt(h))


def main(urban_path, cities_path):
    targets, force, never = cities()
    pops = populations(cities_path)
    all_areas = areas(urban_path)
    snap, places = {}, {}
    for t in targets:
        if t['code'] not in places:
            places[t['code']] = towns(t['code'])
        where = places[t['code']].get(t['key'])
        if not where:
            sys.exit('Not in the town list: %s %s' % (t['code'], t['key']))
        admin = t['admin'] or [pops.get((t['code'], t['key']), (0, ''))[1]]
        area = joined_area(where[0], where[1], t['km'], all_areas)
        if not area:
            print('No built-up area found at the centre of', t['show'])
            continue
        count = 0
        for name, at in places[t['code']].items():
            # Skip the city itself, including its names in other languages, which share its spot.
            if name == t['key'] or at == where or (t['code'], name) in never:
                continue
            known = pops.get((t['code'], name))
            if known and known[0] >= t['keep'] and known[1] not in admin:
                continue
            d = km(where, at)
            if d > t['km'] or not any(a[0] <= at[1] <= a[2] and a[1] <= at[0] <= a[3] and
                                      inside(at[1], at[0], a[4]) for a in area):
                continue
            mine = snap.setdefault(t['code'], {})
            if name in mine and mine[name][1] <= d:
                continue
            mine[name] = (t['show'], d)
            count += 1
        print('%-12s %4d places' % (t['show'], count))
    for (code, name), show in force.items():
        snap.setdefault(code, {})[name] = (show, 0)
    out = {code: {name: v[0] for name, v in sorted(names.items())} for code, names in sorted(snap.items())}
    with open(os.path.join(MAP, 'snap.js'), 'w', encoding='utf-8') as f:
        f.write('window.MAP_SNAP=%s;\n' % json.dumps(out, separators=(',', ':'), ensure_ascii=False))


if __name__ == '__main__':
    if len(sys.argv) != 3:
        sys.exit(__doc__)
    main(sys.argv[1], sys.argv[2])
