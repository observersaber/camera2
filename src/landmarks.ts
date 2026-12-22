/** WGS84 coordinates, metres above ground (height) and sea level (elevation).
 * Building base elevations are approximate. Sources and ODbL details in public/geo/SOURCES.md.
 */
export interface Landmark {
  id: string
  name: string
  lat: number
  lon: number
  height: number
  elevation: number
  kind: 'building' | 'mountain' | 'bridge' | 'monument'
}

export const landmarks: Landmark[] = [
  { id: 'taipei101', name: '台北 101', kind: 'building', lat: 25.033668, lon: 121.56481, height: 508, elevation: 10 },
  { id: 'nanshan', name: '南山廣場', kind: 'building', lat: 25.03439, lon: 121.56714, height: 273, elevation: 10 },
  { id: 'fubon', name: '富邦信義 A25', kind: 'building', lat: 25.039633, lon: 121.570576, height: 266, elevation: 10 },
  { id: 'guanyin', name: '觀音山', kind: 'mountain', lat: 25.135939, lon: 121.426676, height: 0, elevation: 611 },
  { id: 'qixing', name: '七星山', kind: 'mountain', lat: 25.170702, lon: 121.55344, height: 0, elevation: 1118 },
  { id: 'datun', name: '大屯山', kind: 'mountain', lat: 25.178741, lon: 121.522191, height: 0, elevation: 1093 },
  { id: 'miantian', name: '面天山', kind: 'mountain', lat: 25.174295, lon: 121.50513, height: 0, elevation: 980 },
  { id: 'jiantan', name: '劍潭山', kind: 'mountain', lat: 25.084269, lon: 121.529306, height: 0, elevation: 153 },
  { id: 'daluntou', name: '大崙頭山', kind: 'mountain', lat: 25.108831, lon: 121.585323, height: 0, elevation: 475 },
  { id: 'dajian', name: '汐止大尖山', kind: 'mountain', lat: 25.050904, lon: 121.668153, height: 0, elevation: 461 },
  { id: 'xiangshan', name: '象山', kind: 'mountain', lat: 25.026541, lon: 121.575542, height: 0, elevation: 184 },
  { id: 'hushan', name: '虎山峰', kind: 'mountain', lat: 25.031301, lon: 121.583614, height: 0, elevation: 142 },
  { id: 'nangang', name: '南港山', kind: 'mountain', lat: 25.025599, lon: 121.586236, height: 0, elevation: 374 },
  { id: 'muzhi', name: '拇指山', kind: 'mountain', lat: 25.020531, lon: 121.584356, height: 0, elevation: 320 },
  { id: 'erge', name: '二格山', kind: 'mountain', lat: 24.967225, lon: 121.61964, height: 0, elevation: 678 },
  { id: 'fuji', name: '富士山', kind: 'mountain', lat: 35.360681, lon: 138.727351, height: 0, elevation: 3776 },
  { id: 'matterhorn', name: '馬特洪峰', kind: 'mountain', lat: 45.976426, lon: 7.658602, height: 0, elevation: 4478 },
]
