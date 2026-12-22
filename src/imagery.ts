import tzlookup from 'tz-lookup'
import {inTaiwan,type Location} from './locations'

export const imagery={
  TW:{
    title:'正射影像',credit:'內政部國土測繪中心',link:'https://maps.nlsc.gov.tw/',max:19,
    url:'https://wmts.nlsc.gov.tw/wmts/PHOTO2/default/EPSG:3857/{z}/{y}/{x}'
  },
  JP:{
    title:'空照影像',credit:'国土地理院',link:'https://maps.gsi.go.jp/development/ichiran.html',max:18,
    url:'https://cyberjapandata.gsi.go.jp/xyz/seamlessphoto/{z}/{x}/{y}.jpg'
  },
  CH:{
    title:'正射影像',credit:'© swisstopo',link:'https://www.swisstopo.admin.ch/en/orthoimage-swissimage-10',max:20,
    url:'https://wmts.geo.admin.ch/1.0.0/ch.swisstopo.swissimage/default/current/3857/{z}/{x}/{y}.jpeg'
  },
  FR:{
    title:'正射影像',credit:'© IGN · BD ORTHO®',link:'https://cartes.gouv.fr/rechercher-une-donnee/dataset/IGNF_BD-ORTHO',max:19,
    url:'https://data.geopf.fr/wmts?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0&LAYER=ORTHOIMAGERY.ORTHOPHOTOS&STYLE=normal&FORMAT=image/jpeg&TILEMATRIXSET=PM&TILEMATRIX={z}&TILECOL={x}&TILEROW={y}'
  },
  US:{
    title:'空照影像',credit:'USGS · The National Map',link:'https://www.usgs.gov/programs/national-geospatial-program/national-map',max:16,
    url:'https://basemap.nationalmap.gov/arcgis/rest/services/USGSImageryOnly/MapServer/tile/{z}/{y}/{x}'
  },
  satellite:{
    title:'衛星影像',credit:'EOxCloudless',link:'https://cloudless.eox.at/',max:14,
    url:'https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless_3857/default/g/{z}/{y}/{x}.jpg'
  }
} as const
export type Imagery=keyof typeof imagery
const usZones=new Set([
  'New_York','Detroit','Chicago','Denver','Phoenix','Boise','Los_Angeles',
  'Anchorage','Adak','Juneau','Sitka','Metlakatla','Nome','Yakutat','Puerto_Rico'
].map(place=>'America/'+place))
usZones.add('Pacific/Honolulu')

// The offline timezone index helps select a likely source near national borders.
// Coverage of an individual tile is determined by the provider, not the index.
export function imageryAt(p:Location,zoom:number):Imagery{
  if(zoom<9)return 'satellite'
  if(inTaiwan(p))return 'TW'
  const zone=tzlookup(p.lat,p.lon)
  if(zoom>=14&&zone==='Asia/Tokyo'&&p.lat>=23&&p.lat<=46&&p.lon>=122.4&&p.lon<=146)return 'JP'
  if(zone==='Europe/Zurich'||zone==='Europe/Vaduz')return 'CH'
  if(zone==='Europe/Paris')return 'FR'
  if(usZones.has(zone)||/^America\/(Indiana|Kentucky|North_Dakota)\//.test(zone))return 'US'
  return 'satellite'
}
