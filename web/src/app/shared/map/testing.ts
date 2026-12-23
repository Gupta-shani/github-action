import type { Provider } from '@angular/core';
import type { Basemap, Dataset, GisLayer, Village } from '../../core/services/gis.service';
import { MAP_ENGINE, type MapEngine } from './map-engine';
import type { LayerStyle } from './style.model';

/** Test data for the map screens: a plain style, a layer, a basemap and a saved file, each changeable per test. */
export const testStyle = (): LayerStyle => ({
  version: 1,
  visible: true,
  opacity: 1,
  minZoom: 0,
  maxZoom: 24,
  symbol: {
    fillColor: '#1d4ed8',
    fillOpacity: 0.35,
    strokeColor: '#1d4ed8',
    strokeWidth: 1.5,
    strokeOpacity: 1,
    strokeDash: 'solid',
    pointShape: 'circle',
    pointSize: 6,
  },
  renderer: { type: 'single' },
  label: {
    enabled: false,
    attribute: null,
    size: 12,
    color: '#000000',
    haloColor: '#ffffff',
    haloWidth: 1,
    placement: 'center',
    minZoom: 0,
    maxZoom: 24,
    allowOverlap: false,
  },
  extrusion: { enabled: false, attribute: null, height: 10, factor: 1 },
});

export const testLayer = (change: Partial<GisLayer> = {}): GisLayer => ({
  id: 3,
  datasetId: 1,
  datasetName: 'Kanpur villages',
  name: 'Villages',
  geometryType: 'POLYGON',
  featureCount: 120,
  bbox: [80.1, 26.3, 80.5, 26.7],
  attributes: [
    { name: 'NAME', type: 'string', count: 120, distinct: 120, top: [] },
    { name: 'POPULATION', type: 'number', count: 120, distinct: 100, min: 50, max: 9000, top: [] },
  ],
  style: testStyle(),
  styleVersion: 1,
  zOrder: 1,
  version: 1,
  village: false,
  canStyle: true,
  canExport: true,
  ...change,
});

export const testBasemap = (change: Partial<Basemap> = {}): Basemap => ({
  id: 1,
  code: 'osm_streets',
  name: 'Streets (OpenStreetMap)',
  kind: 'XYZ',
  url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
  overlayUrl: null,
  attribution: '© OpenStreetMap contributors',
  category: 'STREET',
  tileSize: 256,
  maxZoom: 19,
  encoding: null,
  isDefault: true,
  isActive: true,
  sortOrder: 10,
  ...change,
});

export const testDataset = (change: Partial<Dataset> = {}): Dataset => ({
  id: 1,
  name: 'Kanpur villages',
  description: null,
  nodeCd: 10,
  nodeName: 'Uttar Pradesh',
  ownerVillageId: null,
  zoneCd: 2,
  zoneName: 'Prayagraj',
  status: 'READY',
  version: 1,
  featureCount: 120,
  bbox: [80.1, 26.3, 80.5, 26.7],
  createdAt: '2026-11-14T10:00:00Z',
  createdBy: 'GIS Administrator',
  lastImport: null,
  sourceFormat: 'KML',
  villages: [{ id: 7, name: 'Rampur' }],
  canUpdate: true,
  canDelete: true,
  canExport: true,
  ...change,
});

export const testVillage = (change: Partial<Village> = {}): Village => ({
  id: 7,
  name: 'Rampur',
  tehsilCode: 'Malihabad',
  tehsilName: 'Malihabad',
  description: null,
  sourceFormat: 'KML',
  fileName: 'rampur.kml',
  fileSize: 2048,
  bbox: [81.8, 25.4, 81.9, 25.5],
  fileCount: 0,
  ownFileId: null,
  ownFileStatus: null,
  ownFeatureCount: null,
  ownFileStage: null,
  ownFileError: null,
  restoreFrom: null,
  updatedAt: '2026-11-18T10:00:00Z',
  updatedBy: 'GIS Administrator',
  ...change,
});

/** The dialog methods the unit-test browser may lack. */
export function supportDialogs(): void {
  HTMLDialogElement.prototype.showModal ??= function () {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close ??= function () {
    this.removeAttribute('open');
    this.dispatchEvent(new Event('close'));
  };
}

/**
 * A map that draws nothing, for unit tests of the screens that hold one: the real map needs WebGL. Every method can be
 * called and does nothing; `ready` is already resolved. `calls` lists the methods the screen called, in order, and
 * `args` what each was last called with.
 */
export function fakeMapEngine(): {
  engine: MapEngine;
  calls: string[];
  args: Map<string, unknown[]>;
  provider: Provider;
} {
  const calls: string[] = [];
  const args = new Map<string, unknown[]>();
  const stand = (name: string): unknown =>
    new Proxy(() => undefined, {
      get: (_, key) =>
        key === 'then'
          ? undefined
          : key === Symbol.toPrimitive
            ? () => 0
            : key === 'toFixed'
              ? () => '0'
              : stand(`${name}.${String(key)}`),
      apply: (_, __, given: unknown[]) => {
        calls.push(name);
        args.set(name, given);
        return stand(name);
      },
    });
  const engine = new Proxy(
    {},
    {
      get: (_, key) =>
        key === 'ready' ? Promise.resolve() : key === 'basemap' ? null : stand(String(key)),
    },
  ) as MapEngine;
  return { engine, calls, args, provider: { provide: MAP_ENGINE, useValue: () => engine } };
}
