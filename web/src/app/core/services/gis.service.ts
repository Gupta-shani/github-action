import type * as GeoJSON from 'geojson';
import { HttpClient, type HttpEvent, HttpEventType, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable, firstValueFrom, map } from 'rxjs';
import type { ListParams, Page } from '../../shared/paging';
import type { LayerAttribute, LayerStyle, RuleCondition } from '../../shared/map/style.model';

export type GeometryType = 'POINT' | 'LINE' | 'POLYGON';
export type Bbox = [number, number, number, number];

/** What the list shows of the import that is running, or that failed. */
export interface ImportState {
  stage: string;
  progress: number;
  error: string | null;
}

export interface Dataset {
  id: number;
  name: string;
  description: string | null;
  /** The file's place: a scheme, or a village (negative code: minus the village's id). */
  nodeCd: number;
  nodeName: string | null;
  /** The village whose own file this is (it is managed on the Villages screen); null for a scheme's file. */
  ownerVillageId: number | null;
  zoneCd: number | null;
  zoneName: string | null;
  status: 'PROCESSING' | 'READY' | 'FAILED';
  version: number;
  featureCount: number;
  bbox: Bbox | null;
  createdAt: string;
  createdBy: string;
  lastImport: ImportState | null;
  /** SURVEY: the scheme's "Surveyor-added plots", made by surveys (no uploaded original; not edited or deleted here). */
  sourceFormat: string | null;
  /** The villages the file lies in. */
  villages: VillageChoice[];
  canUpdate: boolean;
  canDelete: boolean;
  canExport: boolean;
}

export interface DatasetFields {
  name: string;
  description?: string;
  nodeCd: number;
  villageIds: number[];
}

/** A village as a choice: its own number and its name. */
export interface VillageChoice {
  id: number;
  name: string;
  /** The tehsil the village is in; null for a village added before tehsils were asked for. */
  tehsilName?: string | null;
}

/** A tehsil: a code value of the field GIS002 (Master data > Code values). */
export interface Tehsil {
  code: string;
  name: string;
}

/** A village on the Villages screen. */
export interface Village extends VillageChoice {
  tehsilCode: string | null;
  tehsilName: string | null;
  description: string | null;
  sourceFormat: 'SHAPEFILE' | 'KML' | 'KMZ' | 'GEOJSON';
  fileName: string;
  fileSize: number;
  /** Where the village's file has features; null without a file. */
  bbox: Bbox | null;
  /** The GIS files that lie in it (its own file too). */
  fileCount: number;
  /** The village's own file, kept whole as a GIS file; null for a village made before files were kept. */
  ownFileId: number | null;
  ownFileStatus: 'PROCESSING' | 'READY' | 'FAILED' | null;
  ownFeatureCount: number | null;
  ownFileStage: string | null;
  ownFileError: string | null;
  /** A GIS file with the same bytes as the village's file, which can give a village without its own file the whole file. */
  restoreFrom: { id: number; name: string } | null;
  updatedAt: string;
  updatedBy: string;
}

export interface HierarchyNode {
  cd: number;
  level: number;
  name: string;
  path: string;
  parent: { cd: number; name: string } | null;
}

export interface GisLayer {
  id: number;
  datasetId: number;
  datasetName: string;
  name: string;
  geometryType: GeometryType;
  featureCount: number;
  bbox: Bbox | null;
  attributes: LayerAttribute[];
  style: LayerStyle;
  styleVersion: number;
  zOrder: number;
  version: number;
  /** A village's own file: loaded with the schemes whose files lie in that village, drawn under the scheme's files. */
  village: boolean;
  canStyle: boolean;
  canExport: boolean;
}

/** Feature ids of a layer's surveyed plots, by survey state. */
export interface SurveyStatus {
  approved: number[];
  waiting: number[];
}

export interface Basemap {
  id: number;
  code: string;
  name: string;
  kind: 'XYZ' | 'TERRAIN';
  url: string;
  overlayUrl: string | null;
  attribution: string;
  category: 'STREET' | 'SATELLITE' | 'TERRAIN' | 'OTHER';
  tileSize: 256 | 512;
  maxZoom: number;
  encoding: 'terrarium' | 'mapbox' | null;
  isDefault: boolean;
  isActive: boolean;
  sortOrder: number;
}

/** What is sent to add or change a basemap. */
export type BasemapFields = Omit<Basemap, 'id' | 'overlayUrl' | 'encoding'> & {
  overlayUrl?: string;
  encoding?: 'terrarium' | 'mapbox';
};

export interface FeatureRow {
  id: number;
  properties: Record<string, string | number | boolean>;
}

/** `more` = more rows match than `total` says (a filtered count stops at 10,000). */
export interface FeaturePage {
  total: number;
  more?: boolean;
  rows: FeatureRow[];
}

/** Who made a plot change and when: the surveyor who sent it, and the reviewer who approved it. */
export interface PlotMade {
  submissionId: number;
  by: string;
  at: string;
  approvedBy: string | null;
  approvedAt: string | null;
}

export interface PlotRef {
  featureId: number;
  plotNo: string | null;
}

/** Where a surveyed plot came from and what became of it (a plot never surveyed has none). */
export interface PlotLineage {
  subPlotOf: (PlotRef & PlotMade) | null;
  dividedInto: (PlotMade & { parts: PlotRef[] })[];
  joinedFrom: (PlotMade & { plots: PlotRef[] }) | null;
  joinedInto: (PlotRef & PlotMade) | null;
}

export interface FeatureDetail extends FeatureRow {
  /** Null for a feature the file holds without a shape (kept as uploaded, not drawn). */
  bbox: Bbox | null;
  geometryType: string | null;
  vertices: number | null;
  areaSqM: number | null;
  lengthM: number | null;
  center: [number, number] | null;
  geometry: GeoJSON.Geometry | null;
  layerId: number;
  layerName: string;
  datasetName: string;
  /** A plot surveyors divided or joined: where it came from, what it became, who did it and when. */
  lineage?: PlotLineage | null;
  /** The survey form's names for the answers it keeps under generated keys (field_7 is "Remark"). */
  labels?: Record<string, { label: string; labelHi: string | null }>;
}

export interface FeatureQuery {
  limit: number;
  offset: number;
  sort?: string;
  descending?: boolean;
  search?: string;
  filters?: RuleCondition[];
}

export interface AttributeStats {
  name: string;
  type: 'number' | 'string' | 'boolean';
  distinct: number;
  values: { value: string | number | boolean; count: number }[];
  min?: number;
  max?: number;
  equal?: number[];
  quantile?: number[];
}

interface DownloadLink {
  url: string;
  fileName: string;
}

export type ExportFormat = 'geojson' | 'kml' | 'kmz' | 'gpkg' | 'dxf' | 'shp' | 'csv' | 'xlsx';

/** The formats a layer can be exported in, as offered to the person. */
export const EXPORT_FORMATS: { value: ExportFormat; label: string }[] = [
  { value: 'xlsx', label: 'Excel (.xlsx)' },
  { value: 'csv', label: 'CSV' },
  { value: 'shp', label: 'Shapefile (.zip)' },
  { value: 'kml', label: 'KML (.kml)' },
  { value: 'kmz', label: 'KMZ (.kmz)' },
  { value: 'gpkg', label: 'GeoPackage (.gpkg)' },
  { value: 'dxf', label: 'AutoCAD DXF (.dxf, shapes only)' },
  { value: 'geojson', label: 'GeoJSON (.geojson)' },
];

/** Progress of an upload: the share of the file that has reached the server, then the answer. */
export type UploadEvent =
  { kind: 'progress'; percent: number } | { kind: 'done'; id: number; importId: number };

export const GIS_API = '/api/v1/gis';

@Injectable({ providedIn: 'root' })
export class GisService {
  private readonly http = inject(HttpClient);

  datasets(): Promise<Dataset[]> {
    return firstValueFrom(this.http.get<Dataset[]>(`${GIS_API}/datasets`));
  }

  /** One page of the GIS files screen (a village's own file is on the Villages screen), of one zone or all, by words. */
  searchDatasets(query: ListParams & { zoneCd?: number }): Promise<Page<Dataset>> {
    return firstValueFrom(
      this.http.get<Page<Dataset>>(`${GIS_API}/datasets/search`, { params: { ...query } }),
    );
  }

  /** The zones of the files on the GIS files screen, A to Z. */
  datasetZones(): Promise<{ cd: number; name: string }[]> {
    return firstValueFrom(
      this.http.get<{ cd: number; name: string }[]>(`${GIS_API}/datasets/zones`),
    );
  }

  nodes(
    permission: 'gis_file.CREATE' | 'gis_file.UPDATE' | 'gis_file.VIEW',
  ): Promise<HierarchyNode[]> {
    return firstValueFrom(
      this.http.get<HierarchyNode[]>(`${GIS_API}/datasets/nodes`, { params: { permission } }),
    );
  }

  /** The fields go first and the file last: the API decides on access before it reads the file. */
  upload(fields: DatasetFields, file: Blob, fileName: string): Observable<UploadEvent> {
    const form = new FormData();
    form.append('name', fields.name);
    form.append('nodeCd', String(fields.nodeCd));
    form.append('villageIds', fields.villageIds.join(','));
    if (fields.description) form.append('description', fields.description);
    form.append('file', file, fileName);
    return this.send(`${GIS_API}/datasets`, form);
  }

  update(id: number, fields: DatasetFields): Promise<void> {
    return firstValueFrom(this.http.patch<void>(`${GIS_API}/datasets/${id}`, fields));
  }

  remove(id: number): Promise<void> {
    return firstValueFrom(this.http.delete<void>(`${GIS_API}/datasets/${id}`));
  }

  /** The file as it was uploaded: a one-time link, opened by the browser as an ordinary download. */
  async original(id: number): Promise<void> {
    startDownload(
      await firstValueFrom(
        this.http.post<DownloadLink>(`${GIS_API}/datasets/${id}/original-link`, null),
      ),
    );
  }

  layers(): Promise<GisLayer[]> {
    return firstValueFrom(this.http.get<GisLayer[]>(`${GIS_API}/layers`));
  }

  /** Which plots of a layer are surveyed, for the map colours (the browser revalidates it with its ETag). */
  surveyStatus(layerId: number): Promise<SurveyStatus> {
    return firstValueFrom(
      this.http.get<SurveyStatus>(`${GIS_API}/layers/${layerId}/survey-status`),
    );
  }

  basemaps(): Promise<Basemap[]> {
    return firstValueFrom(this.http.get<Basemap[]>(`${GIS_API}/basemaps`));
  }

  /** Every basemap, switched off ones included: for the management screen. */
  /** One page of every basemap, for the management screen, by words. */
  allBasemaps(query: ListParams): Promise<Page<Basemap>> {
    return firstValueFrom(
      this.http.get<Page<Basemap>>(`${GIS_API}/basemaps/all`, { params: { ...query } }),
    );
  }

  /** The codes in use and the highest order, for a new basemap. */
  basemapsTaken(): Promise<{ codes: string[]; maxOrder: number }> {
    return firstValueFrom(
      this.http.get<{ codes: string[]; maxOrder: number }>(`${GIS_API}/basemaps/taken`),
    );
  }

  /** Adds a basemap (no id) or changes one. */
  saveBasemap(id: number | null, basemap: BasemapFields): Promise<{ id: number }> {
    return firstValueFrom(
      id === null
        ? this.http.post<{ id: number }>(`${GIS_API}/basemaps`, basemap)
        : this.http.put<{ id: number }>(`${GIS_API}/basemaps/${id}`, basemap),
    );
  }

  removeBasemap(id: number): Promise<void> {
    return firstValueFrom(this.http.delete<void>(`${GIS_API}/basemaps/${id}`));
  }

  /** One page of the villages, by words. */
  villages(query: ListParams): Promise<Page<Village>> {
    return firstValueFrom(
      this.http.get<Page<Village>>(`${GIS_API}/villages`, { params: { ...query } }),
    );
  }

  villageChoices(): Promise<VillageChoice[]> {
    return firstValueFrom(this.http.get<VillageChoice[]>(`${GIS_API}/villages/choices`));
  }

  /** Adds a village (no id, a file needed) or changes one (the file is optional: without it the village keeps its file). */
  saveVillage(
    id: number | null,
    fields: { tehsilCode: string; name: string; description: string },
    file: { data: Blob; name: string } | null,
  ): Promise<unknown> {
    const form = new FormData();
    form.append('tehsilCode', fields.tehsilCode);
    form.append('name', fields.name);
    if (fields.description) form.append('description', fields.description);
    if (file) form.append('file', file.data, file.name);
    return firstValueFrom(
      id === null
        ? this.http.post(`${GIS_API}/villages`, form)
        : this.http.put(`${GIS_API}/villages/${id}`, form),
    );
  }

  tehsils(): Promise<Tehsil[]> {
    return firstValueFrom(this.http.get<Tehsil[]>(`${GIS_API}/villages/tehsils`));
  }

  /** A village made before files were kept gets its whole file from a GIS file with the same bytes. */
  restoreVillageFile(id: number): Promise<{ fileId: number }> {
    return firstValueFrom(
      this.http.post<{ fileId: number }>(`${GIS_API}/villages/${id}/restore-file`, {}),
    );
  }

  removeVillage(id: number): Promise<void> {
    return firstValueFrom(this.http.delete<void>(`${GIS_API}/villages/${id}`));
  }

  saveStyle(
    layerId: number,
    style: LayerStyle,
  ): Promise<{ style: LayerStyle; styleVersion: number }> {
    return firstValueFrom(
      this.http.put<{ style: LayerStyle; styleVersion: number }>(
        `${GIS_API}/layers/${layerId}/style`,
        style,
      ),
    );
  }

  resetStyle(layerId: number): Promise<{ style: LayerStyle; styleVersion: number }> {
    return firstValueFrom(
      this.http.delete<{ style: LayerStyle; styleVersion: number }>(
        `${GIS_API}/layers/${layerId}/style`,
      ),
    );
  }

  reorder(layerIds: number[]): Promise<void> {
    return firstValueFrom(this.http.put<void>(`${GIS_API}/layers/order`, { layerIds }));
  }

  stats(layerId: number, attribute: string, classes = 5): Promise<AttributeStats> {
    return firstValueFrom(
      this.http.get<AttributeStats>(`${GIS_API}/layers/${layerId}/stats`, {
        params: { attribute, classes },
      }),
    );
  }

  features(layerId: number, query: FeatureQuery): Promise<FeaturePage> {
    let params = new HttpParams().set('limit', query.limit).set('offset', query.offset);
    if (query.sort)
      params = params.set('sort', query.sort).set('dir', query.descending ? 'desc' : 'asc');
    params = this.filterParams(params, query);
    return firstValueFrom(
      this.http.get<FeaturePage>(`${GIS_API}/layers/${layerId}/features`, { params }),
    );
  }

  feature(layerId: number, featureId: number): Promise<FeatureDetail> {
    return firstValueFrom(
      this.http.get<FeatureDetail>(`${GIS_API}/layers/${layerId}/features/${featureId}`),
    );
  }

  /**
   * Starts an export. The API checks the right to export and answers with a one-time link; the browser then downloads
   * from that link itself, straight to disk, so the download shows up at once however large the file is.
   */
  async export(
    layerId: number,
    format: ExportFormat,
    query: Pick<FeatureQuery, 'search' | 'filters'> = {},
  ): Promise<{ fileName: string; rows: number }> {
    const link = await firstValueFrom(
      this.http.post<DownloadLink & { rows: number }>(`${GIS_API}/layers/${layerId}/export-link`, {
        format,
        ...(query.search ? { search: query.search } : {}),
        ...(query.filters?.length ? { filters: query.filters } : {}),
      }),
    );
    startDownload(link);
    return link;
  }

  private filterParams(
    params: HttpParams,
    query: Pick<FeatureQuery, 'search' | 'filters'>,
  ): HttpParams {
    if (query.search) params = params.set('search', query.search);
    if (query.filters?.length) params = params.set('filters', JSON.stringify(query.filters));
    return params;
  }

  private send(url: string, form: FormData): Observable<UploadEvent> {
    return this.http
      .post<{ id: number; importId: number }>(url, form, {
        reportProgress: true,
        observe: 'events',
      })
      .pipe(
        map((event: HttpEvent<{ id: number; importId: number }>): UploadEvent | null => {
          if (event.type === HttpEventType.UploadProgress) {
            return {
              kind: 'progress',
              percent: event.total ? Math.round((100 * event.loaded) / event.total) : 0,
            };
          }
          return event.type === HttpEventType.Response && event.body
            ? { kind: 'done', ...event.body }
            : null;
        }),
        // Only progress and the final answer matter to the page.
        (source) =>
          new Observable<UploadEvent>((subscriber) =>
            source.subscribe({
              next: (event) => event && subscriber.next(event),
              error: (error) => subscriber.error(error),
              complete: () => subscriber.complete(),
            }),
          ),
      );
  }
}

/** Opens a one-time download link: the browser saves the file itself and shows it in its downloads at once. */
function startDownload(link: DownloadLink): void {
  const anchor = document.createElement('a');
  anchor.href = link.url;
  anchor.download = link.fileName;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
}

/** Hands a file made in the page (the map image) to the browser's "save" mechanism. */
export function saveBlob(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
