#!/usr/bin/env python3
"""Generate genuine ORS driving-car isochrones, never synthetic geometries."""
import argparse, json, os, sys, time, urllib.request, urllib.error
from pathlib import Path

RANGES=[900,1800,2700,3600]
API='https://api.openrouteservice.org/v2/isochrones/driving-car'

def records(obj):
    if isinstance(obj,list): return obj
    if isinstance(obj,dict):
        for k in ('features','departments','hospitals','ae_departments','data','items','locations'):
            if isinstance(obj.get(k),list): return obj[k]
    raise ValueError('Cannot identify hospital list in ae_departments.json; inspect JSON keys.')

def coord(rec):
    prop=rec.get('properties',rec)
    if rec.get('geometry',{}).get('type')=='Point':
        a=rec['geometry']['coordinates'];return [float(a[0]),float(a[1])]
    for obj in (prop,rec):
        if isinstance(obj.get('coordinates'),(list,tuple)) and len(obj['coordinates'])>=2:
            a=obj['coordinates'];return [float(a[0]),float(a[1])]
        for lon,lat in [('longitude','latitude'),('lon','lat'),('lng','lat'),('Long','Lat'),('Longitude','Latitude')]:
            if lon in obj and lat in obj:return [float(obj[lon]),float(obj[lat])]
    raise ValueError('No coordinates found for hospital: '+str(prop)[:120])

def label(rec,i):
    p=rec.get('properties',rec)
    return str(next((p[k] for k in ('name','hospital','hospital_name','site_name','site','id') if p.get(k)),f'AE_{i}'))

def main():
    a=argparse.ArgumentParser()
    a.add_argument('--input',default='data/ae_departments.json')
    a.add_argument('--output',default='data/ae_drive_isochrones.geojson')
    a.add_argument('--pause',type=float,default=1.5)
    args=a.parse_args()
    key=os.environ.get('ORS_API_KEY')
    if not key: sys.exit('Missing ORS_API_KEY environment variable. No request sent.')
    obj=json.loads(Path(args.input).read_text(encoding='utf-8-sig'))
    hospitals=records(obj)
    out=Path(args.output);out.parent.mkdir(parents=True,exist_ok=True)
    features=[];failures=[]
    # Save after every hospital so interrupted runs can recover the work.
    for i,h in enumerate(hospitals,1):
        name=label(h,i)
        try:
            lon,lat=coord(h)
            if not (-11<=lon<=4 and 49<=lat<=61):raise ValueError(f'Unexpected UK coordinates: {lon}, {lat}')
            body=json.dumps({'locations':[[lon,lat]],'range':RANGES,'range_type':'time','units':'m','location_type':'start'}).encode()
            req=urllib.request.Request(API,data=body,headers={'Authorization':key,'Content-Type':'application/json','Accept':'application/geo+json'},method='POST')
            for attempt in range(4):
                try:
                    with urllib.request.urlopen(req,timeout=90) as resp:result=json.load(resp)
                    break
                except urllib.error.HTTPError as e:
                    detail=e.read().decode('utf-8','replace')[:350]
                    if e.code in (429,500,502,503,504) and attempt<3:
                        time.sleep(min(60,5*2**attempt));continue
                    raise RuntimeError(f'ORS HTTP {e.code}: {detail}')
            polys=result.get('features',[])
            if len(polys)!=4:raise ValueError(f'Expected 4 polygons, got {len(polys)}')
            for feature in polys:
                feature.setdefault('properties',{}).update({'hospital':name,'hospital_index':i,'hospital_lon':lon,'hospital_lat':lat,'source':'openrouteservice driving-car','model':'road-network estimated, no live traffic'})
                features.append(feature)
            out.write_text(json.dumps({'type':'FeatureCollection','features':features},ensure_ascii=False))
            print(f'{i}/{len(hospitals)}: {name}: {len(polys)} intervals',flush=True)
            time.sleep(max(0,args.pause))
        except Exception as e:
            failures.append({'hospital':name,'error':str(e)})
            print(f'FAILED {name}: {e}',file=sys.stderr)
    (out.parent/'ae_isochrone_failures.json').write_text(json.dumps(failures,indent=2))
    print(f'Saved {len(features)} genuine polygons to {out}; failures: {len(failures)}')
    if failures:sys.exit(1)
if __name__=='__main__':main()
