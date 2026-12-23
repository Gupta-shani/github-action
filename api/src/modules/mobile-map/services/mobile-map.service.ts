import { Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { Actor } from '../../auth/services/admin-transaction.service.js';
import type { ClientInfo } from '../../auth/decorators/client-info.js';
import { GisAccess } from '../../gis/services/gis-access.service.js';
import {
  LayersService,
  MAX_TILE_LAYERS,
} from '../../gis/services/layers.service.js';
import { styleAttributes } from '../../gis/utils/style.js';

/**
 * The deepest zoom with tiles, as on the web map: every feature is in the tiles from zoom 14, and zoom 16 holds about
 * 15 cm of detail. Closer in, the map scales these tiles up instead of downloading new ones; an offline region of the
 * scheme needs zooms 0 to this one only.
 */
const TILE_MAX_ZOOM = 16;

/** The map of the mobile app: zone, then scheme, then that scheme's GIS files as vector tiles. */
@Injectable()
export class MobileMapService {
  constructor(
    private readonly access: GisAccess,
    private readonly layers: LayersService,
  ) {}

  /**
   * The schemes (hierarchy level 3) in which the caller may see GIS files, under their zones: both dropdowns from one
   * small answer. A grant on a zone covers its schemes; a grant on a scheme or on a place below it shows that scheme.
   */
  places(actor: Actor, client: ClientInfo) {
    return this.access.tx(actor, client, async (tx) => {
      const { rows } = await tx.execute<{
        zoneCd: number;
        zoneName: string;
        schemeCd: number;
        schemeName: string;
      }>(sql`
        SELECT DISTINCT h.lvl2_cd AS "zoneCd", h.lvl2_value AS "zoneName", h.lvl3_cd AS "schemeCd", h.lvl3_value AS "schemeName"
          FROM master.proj_hier h
          JOIN master.permission_anchors('gis_file.VIEW') a
            ON a.node_cd IN (h.lvl3_cd, h.lvl4_cd, h.lvl5_cd, h.lvl6_cd, h.lvl7_cd, h.leaf_cd)
            OR (a.scope = 'SUBTREE' AND a.node_cd IN (h.lvl1_cd, h.lvl2_cd))
         WHERE h.status = 'ACTIVE' AND h.lvl3_cd IS NOT NULL
         ORDER BY 2, 1, 4, 3`);
      const zones = new Map<
        number,
        { cd: number; name: string; schemes: { cd: number; name: string }[] }
      >();
      for (const row of rows) {
        let zone = zones.get(row.zoneCd);
        if (!zone)
          zones.set(
            row.zoneCd,
            (zone = { cd: row.zoneCd, name: row.zoneName, schemes: [] }),
          );
        zone.schemes.push({ cd: row.schemeCd, name: row.schemeName });
      }
      return [...zones.values()];
    });
  }

  /**
   * The layers of the scheme's files and of its villages' files (`village`: drawn under the scheme's; the app's Scheme /
   * Village choice picks which a tap surveys) the caller may see, bottom of the drawing order first, and the tile addresses:
   * one per 60 layers (what one tile request may hold), so a map with many files still asks once per tile and source.
   * Layer <id> reads `sources[layer.source]`, where it is named "l<id>".
   */
  async scheme(actor: Actor, client: ClientInfo, schemeCd: number) {
    const layers = (
      await this.layers.forScheme(actor, client, schemeCd)
    ).reverse();
    const boxes = layers.flatMap((layer) => (layer.bbox ? [layer.bbox] : []));
    const edge = (i: number, pick: (...values: number[]) => number) =>
      pick(...boxes.map((box) => box[i]!));
    const sources: string[] = [];
    for (let i = 0; i < layers.length; i += MAX_TILE_LAYERS) {
      const part = layers.slice(i, i + MAX_TILE_LAYERS);
      const l = JSON.stringify(
        part.map((layer) => [layer.id, styleAttributes(layer.style).sort()]),
      );
      // The data versions are in the address, so a replaced file is fetched anew and an unchanged one comes from the cache.
      sources.push(
        `/api/v1/gis/layers/tiles/{z}/{x}/{y}?v=${part.map((layer) => layer.version).join('.')}&l=${encodeURIComponent(l)}`,
      );
    }
    return {
      bbox: boxes.length
        ? [
            edge(0, Math.min),
            edge(1, Math.min),
            edge(2, Math.max),
            edge(3, Math.max),
          ]
        : null,
      maxzoom: TILE_MAX_ZOOM,
      sources,
      layers: layers.map(
        (
          { id, name, datasetName, geometryType, style, attributes, village },
          index,
        ) => ({
          id,
          name,
          file: datasetName,
          village,
          geometryType,
          style,
          // The map needs only the type of an attribute (number or text) to draw by it.
          attributes: attributes.map(({ name: attribute, type }) => ({
            name: attribute,
            type,
          })),
          source: Math.floor(index / MAX_TILE_LAYERS),
        }),
      ),
    };
  }
}
