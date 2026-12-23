import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import type { ListParams, Page } from '../../../shared/paging';

export interface ActionValues {
  name: string;
  active: boolean;
}

export interface Action extends ActionValues {
  id: number;
  code: string;
  /** One of the actions the portal's own screens check. */
  system: boolean;
  /** Resources that have this action. */
  used: number;
}

export interface ResourceValues {
  name: string;
  description: string;
  active: boolean;
}

export interface Resource {
  id: number;
  code: string;
  name: string;
  description: string | null;
  /** A screen of the portal itself: it cannot be made inactive or deleted. */
  system: boolean;
  active: boolean;
  permissions: number;
}

export interface PermissionValues {
  description: string;
  active: boolean;
}

/** An action on a resource: what is ticked on a role. */
export interface CatalogPermission {
  id: number;
  code: string;
  description: string | null;
  resourceId: number;
  resource: string;
  action: string;
  active: boolean;
  /** An action of a screen of the portal itself: it cannot be made inactive or deleted. */
  system: boolean;
  roles: number;
  policies: number;
}

/** A resource or an action as a choice in a list. */
export interface CatalogChoice {
  id: number;
  code: string;
  name: string;
  system: boolean;
}

const API = '/api/v1/access';

/** What can be protected and how: actions, resources and the permissions made of the two. */
@Injectable({ providedIn: 'root' })
export class AccessService {
  private readonly http = inject(HttpClient);

  actions(query: ListParams): Promise<Page<Action>> {
    return firstValueFrom(this.http.get<Page<Action>>(`${API}/actions`, { params: { ...query } }));
  }

  createAction(action: ActionValues & { code: string }): Promise<unknown> {
    return firstValueFrom(this.http.post(`${API}/actions`, action));
  }

  updateAction(id: number, action: ActionValues): Promise<void> {
    return firstValueFrom(this.http.patch<void>(`${API}/actions/${id}`, action));
  }

  removeAction(id: number): Promise<void> {
    return firstValueFrom(this.http.delete<void>(`${API}/actions/${id}`));
  }

  resources(query: ListParams & { id?: number }): Promise<Page<Resource>> {
    return firstValueFrom(
      this.http.get<Page<Resource>>(`${API}/resources`, { params: { ...query } }),
    );
  }

  /** Every resource by name, for the resources screen's filter. */
  resourceChoices(): Promise<CatalogChoice[]> {
    return firstValueFrom(this.http.get<CatalogChoice[]>(`${API}/resources/choices`));
  }

  createResource(resource: ResourceValues & { code: string }): Promise<unknown> {
    return firstValueFrom(this.http.post(`${API}/resources`, resource));
  }

  updateResource(id: number, resource: ResourceValues): Promise<void> {
    return firstValueFrom(this.http.patch<void>(`${API}/resources/${id}`, resource));
  }

  removeResource(id: number): Promise<void> {
    return firstValueFrom(this.http.delete<void>(`${API}/resources/${id}`));
  }

  permissions(query: ListParams & { resourceId?: number }): Promise<Page<CatalogPermission>> {
    return firstValueFrom(
      this.http.get<Page<CatalogPermission>>(`${API}/permissions`, { params: { ...query } }),
    );
  }

  /** Every resource and every active action, for the permissions screen's filter and form. */
  permissionChoices(): Promise<{ resources: CatalogChoice[]; actions: CatalogChoice[] }> {
    return firstValueFrom(
      this.http.get<{ resources: CatalogChoice[]; actions: CatalogChoice[] }>(
        `${API}/permissions/choices`,
      ),
    );
  }

  createPermission(
    permission: PermissionValues & { resourceId: number; actionId: number },
  ): Promise<unknown> {
    return firstValueFrom(this.http.post(`${API}/permissions`, permission));
  }

  updatePermission(id: number, permission: PermissionValues): Promise<void> {
    return firstValueFrom(this.http.patch<void>(`${API}/permissions/${id}`, permission));
  }

  removePermission(id: number): Promise<void> {
    return firstValueFrom(this.http.delete<void>(`${API}/permissions/${id}`));
  }
}
