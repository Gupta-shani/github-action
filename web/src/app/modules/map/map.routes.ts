import type { Routes } from '@angular/router';
import { permissionGuard } from '../../core/permission.guard';

/** Everything about the map: the viewer, the GIS files behind it, villages, layer styles and basemaps. */
export const MAP_ROUTES: Routes = [
  {
    path: 'map',
    canActivate: [permissionGuard],
    data: { permission: 'gis_file.VIEW' },
    loadComponent: () => import('./viewer/map').then((m) => m.MapPage),
  },
  {
    path: 'files',
    canActivate: [permissionGuard],
    data: { permission: 'gis_file.VIEW' },
    loadComponent: () => import('./files/files').then((m) => m.Files),
  },
  {
    path: 'styles',
    canActivate: [permissionGuard],
    data: { permission: 'gis_style.UPDATE' },
    loadComponent: () => import('./styles/styles').then((m) => m.Styles),
  },
  {
    path: 'villages',
    canActivate: [permissionGuard],
    data: { permission: 'gis_village.VIEW' },
    loadComponent: () => import('./villages/villages').then((m) => m.Villages),
  },
  {
    path: 'basemaps',
    canActivate: [permissionGuard],
    data: { permission: 'gis_basemap.UPDATE' },
    loadComponent: () => import('./basemaps/basemaps').then((m) => m.Basemaps),
  },
];
