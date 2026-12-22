# 地景資料與使用條件

本頁提供下載的 GeoJSON 圖層衍生自 [© OpenStreetMap contributors](https://www.openstreetmap.org/copyright) 貢獻的資料，以 [Open Database License 1.0](https://opendatacommons.org/licenses/odbl/1-0/) 釋出。請在再利用時保留署名與授權資訊。圖層採 WGS84 座標，每個點依序記錄經度、緯度。高程、影像及另選的城市模型各有使用條件。

## 連網選點圖層

圖磚於檢視時依地圖範圍請求，不含在單檔內。位置搜尋使用 [Photon](https://github.com/komoot/photon#demo-server) 及 [© OpenStreetMap contributors](https://www.openstreetmap.org/copyright)。街道圖和影像疊圖使用 [OpenFreeMap](https://openfreemap.org/quick_start/)、[© OpenMapTiles](https://openmaptiles.org/) 和 OpenStreetMap。

- 台灣使用[內政部國土測繪中心](https://maps.nlsc.gov.tw/S09SOA/pro/Wmts_ajax_main.jsp)的 EMAP 與 PHOTO2。
- 日本使用 [国土地理院・地理院タイル](https://maps.gsi.go.jp/development/ichiran.html)的全国最新写真（シームレス）。
- 瑞士使用 [© swisstopo](https://www.swisstopo.admin.ch/en/orthoimage-swissimage-10) 的 SWISSIMAGE。
- 法國使用 [© IGN · BD ORTHO®](https://cartes.gouv.fr/rechercher-une-donnee/dataset/IGNF_BD-ORTHO)。
- 美國使用 [The National Map](https://www.usgs.gov/faqs/what-are-base-map-services-or-urls-used-national-map)。Map services and data available from U.S. Geological Survey, National Geospatial Program.
- 全球衛星底圖使用 [EOxCloudless](https://cloudless.eox.at) by EOX IT Services GmbH (Contains modified Copernicus Sentinel data 2016)，依 [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) 使用。相機、道路與步道由網頁另外繪製。

## 全球三維地景

連網時依機位向 [OpenFreeMap](https://openfreemap.org/) 讀取 [© OpenMapTiles](https://openmaptiles.org/docs/schema/) 向量圖磚，圖資由 [© OpenStreetMap contributors](https://www.openstreetmap.org/copyright) 提供，適用 ODbL 1.0。近景使用第 14 級建築輪廓，外圍以較低解析度呈現河湖、道路、林地與公園。範圍隨緯度、圖磚位置及資料完整度而變。

- 機位約 4.4 公里內最多保留 12,500 個建築或建築分部的多邊形，優先保留高度達 80 公尺的建物。跨圖磚的建物可能分段。外牆材質及窗戶為模擬效果。
- `render_height` 和 `render_min_height` 分別表示頂部及底部離地高度，可能來自標註或[樓層數換算](https://github.com/openmaptiles/planetiler-openmaptiles/blob/main/src/main/java/org/openmaptiles/layers/Building.java)。頂部高度為 5 公尺時無法與預設值區分，視為缺值。缺值時，輪廓面積小於 55 平方公尺估高 3.4 公尺，55 至未滿 220 平方公尺估高 6.8 公尺，其餘估高 9.8 公尺。
- 依距離及標註資訊選取最多 36 個具名山峰、紀念物及觀景點等地標。山峰優先採用圖資海拔，地標位置可能落在建築內部。天際線、屋頂位置及遮擋程度僅供構圖參考。

地表貼圖依機位選用上列航照或衛星影像，將圖磚拼接後投影至高程網格。影像缺漏處保留模擬地表。拍攝年代、光影及水位可能與模擬時間不同。使用取景圖時請保留所用圖層的署名，另依各來源條款確認發布及再利用範圍。

基礎地形使用 [Mapzen Terrain Tiles](https://registry.opendata.aws/terrain-tiles/)，連網時可由 [Mapterhorn Terrain](https://mapterhorn.com/attribution/) 補充近景高程。各地資料來源與限制詳見[地形資料來源](../terrain/attribution.html)。

## 選用的 3D Tiles

這兩種模式使用 [CesiumJS](https://cesium.com/platform/cesiumjs/) 連網載入視野內的圖磚。相機高度以 EGM96 模型換算為 WGS84 橢球高。模型年代、垂直基準與地形誤差可能使建物底部與地表錯位。

- 日本使用国土交通省 [Project PLATEAU](https://www.mlit.go.jp/plateau/opendata/) 的[建築模型目錄](https://api.plateauview.mlit.go.jp/datacatalog/3dtiles/all-bldg-maxlod2-latest/tileset.json)，選取機位附近最多兩個地方自治體的資料，最高細節層級為 LoD2。模型由各地方自治體持有著作權，本頁依 [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) 將模型與模擬天空及地形合成。各地涵蓋範圍、屋頂及紋理細節不同，請查閱[官方授權說明](https://www.mlit.go.jp/plateau/start-guide/)及各資料集標示。
- [Google Maps Photorealistic 3D Tiles](https://developers.google.com/maps/documentation/tile/3d-tiles) 需自備已啟用 Map Tiles API 及計費的金鑰。瀏覽器將金鑰隨請求送往 Google，使用量可能產生費用。請保留 Google Maps 標誌及畫面中各資料提供者的署名，遵守 [Map Tiles API 使用政策](https://developers.google.com/maps/documentation/tile/policies)對儲存、擷取及再利用的限制。顯示此圖層時網頁停用取景圖匯出。

## 大台北地區

[水域](./taipei-water.geojson) 與 [道路](./taipei-roads.geojson) 取自 [Geofabrik 台灣分區](https://download.geofabrik.de/asia/taiwan/) 的 taiwan-261209-free.shp.zip。選取首點位於東經 121.28 至 121.85 度、北緯 24.85 至 25.29 度之間的圖徵。

- 水域保留面積至少一公頃的河道、水庫及一般水域，拆分為 227 個多邊形，補註部分河段名稱。河岸線未反映潮位或季節變化。
- 道路保留主要幹道，市區另納入部分次幹道。依道路等級串接相鄰路段，簡化為 3,022 條折線。僅供定位參考。

### 步道、街巷與拍攝地點

[詳細地圖](./detail.geojson) 取自 [Geofabrik 台灣分區](https://download.geofabrik.de/asia/taiwan/) 的 taiwan-261217-free.shp.zip，另依 OpenStreetMap 的節點與輪廓補上部分登山口、觀景台及地標。資料涵蓋信義區與四獸山、大稻埕及淡水漁人碼頭周邊，包含 8,375 條線及 195 個地點。四個示範地點可對照[象山超然亭附近觀景點](https://www.openstreetmap.org/node/3259508761)、[虎山觀景點](https://www.openstreetmap.org/node/4325694143)、[大稻埕碼頭](https://www.openstreetmap.org/node/1942197448)與[淡水漁人碼頭](https://www.openstreetmap.org/node/9989764684)，另收錄[情人橋](https://www.openstreetmap.org/way/75606910)南端。

- 道路依名稱及類型合併相接路段。示範地點周圍的線條簡化容差約 0.55 公尺，較外圍為 1.6 公尺。外圍地區省略部分無名小路。無路名時保留空字串。
- 無名觀景點使用所在山名或「觀景點」作提示。碼頭位置採客船站，建物和平台位置可能是輪廓中心。各處的實際拍攝位置仍須現地確認。
- 圖層未收錄分類為施工中的路段。步道及通行權可能變動，地圖僅供選擇機位，請依現場公告通行。

[建築](./taipei-buildings.geojson) 來自 [OpenFreeMap](https://openfreemap.org/) 的 [© OpenMapTiles](https://openmaptiles.org/docs/schema/) 建築圖層，圖資由 [OpenStreetMap](https://www.openstreetmap.org/copyright) 提供。使用 20261122_124456_pt 版第 14 級的 9 張圖磚，篩選台北 101 周邊約 2.5 公里內的建築，移除過小、重複及隱藏的輪廓，留下 6,292 個建築或建築分部的多邊形。台北 101 主塔另外建模。

- height 為地上高度，單位為公尺。取自原始高度標註或[依樓層數推估](https://github.com/openmaptiles/planetiler-openmaptiles/blob/main/src/main/java/org/openmaptiles/layers/Building.java)。原值 5 公尺與預設值無法區分，均以 null 表示，共 1,673 筆。minHeight 記錄部分建築分部的底部離地高度。
- 南山廣場主塔的各段估算高度按比例調整至整棟標註的 273 公尺。建築輪廓已簡化，部分跨圖磚的建築可能分段，取景時的天際線與遮擋僅供估算。

## 富士五湖

[富士五湖水域](./fuji-water.geojson) 取自 OpenStreetMap 的[河口湖](https://www.openstreetmap.org/relation/2313174)第 19 版、[精進湖](https://www.openstreetmap.org/relation/2313177)第 12 版、[山中湖](https://www.openstreetmap.org/relation/9440752)第 4 版、[西湖](https://www.openstreetmap.org/relation/9440753)第 9 版及[本栖湖](https://www.openstreetmap.org/relation/9440754)第 7 版。依節點串接各湖岸線，保留河口湖的 2 個內環及精進湖的 6 個內環，以呈現湖中島嶼。圖層未含逐日水位。

## 地標

地標清單存放在專案的 src/landmarks.ts。台北 101 的位置取[尖塔輪廓](https://www.openstreetmap.org/way/615183623)中心，樓高依[官方資料](https://www.taipei-101.com.tw/tw/corporate/about)為 508 公尺。另選取[南山廣場](https://www.openstreetmap.org/way/383731054)與[富邦信義 A25](https://www.openstreetmap.org/way/1010525370)。三棟建物的基地海拔皆暫估為 10 公尺。

台北周邊 12 座山峰的座標及海拔採用 [OpenStreetMap 山峰節點](https://api.openstreetmap.org/api/0.6/nodes.json?nodes=274937904,1513906964,1519026317,1662377765,2268440736,2268440738,2268440742,2299907396,2355932530,4254423699,5585727570,5585899094)。海外預設地點另標示[富士山劍峰](https://www.openstreetmap.org/node/873531353)與[馬特洪峰](https://www.openstreetmap.org/node/26863664)。海拔取整數公尺，富士山高度亦可參考[日本氣象廳](https://www.data.jma.go.jp/vois/data/tokyo/314_Fujisan/314_index.html)。

另在 src/towers.ts 依 OpenStreetMap 的[巴黎鐵塔](https://www.openstreetmap.org/way/1462597762)及[東京鐵塔](https://www.openstreetmap.org/way/315657519)輪廓推算塔心與朝向。模型分別採用塔高 330 與 333 公尺，基地海拔暫估為 33.5 與 18 公尺。塔腳、桁架及觀景台形狀均已簡化。

## 手動更新

在專案根目錄執行 `node scripts/hydro-tools/detail.mjs` 可獨立更新詳細地圖。請一併核對腳本中附有 OpenStreetMap 編號的地標位置及名稱。

網站已隨附資料。在專案根目錄執行 `node scripts/hydro-tools/fuji.mjs` 即可重新擷取富士五湖圖層。要更新大台北地區的三個 GeoJSON 圖層，可用 Node.js 執行下列指令。工具使用獨立的套件目錄，會下載最新資料並覆寫三份圖層。新版圖資的數量及細節可能改變，地標清單須另行核對。

~~~sh
npm install --prefix scripts/hydro-tools --ignore-scripts --no-save --package-lock=false @mapbox/vector-tile@2.0.4 pbf@4.0.2 shapefile@0.6.6 @turf/area@7.5.1 @turf/simplify@7.5.1
node scripts/hydro-tools/generate.mjs
~~~
