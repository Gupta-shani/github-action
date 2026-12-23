import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import type { ListParams, Page } from '../../../shared/paging';

export interface HierarchyNode {
  cd: number;
  name: string;
  nodeType: string | null;
  userCd: string | null;
}

/** A node in the flat list, with the names of the nodes above it. */
export interface NodeEntry extends HierarchyNode {
  level: number;
  /** The node it is under; none for a top-level node. */
  parentCd: number | null;
  path: string[];
}

/** The children of a node (the top-level nodes when `path` is empty) and the path that leads to it. */
export interface Listing {
  path: HierarchyNode[];
  nodes: HierarchyNode[];
  level: number;
}

export interface NodeFields {
  name: string;
  nodeType: string;
}

const API = '/api/v1/hierarchy/nodes';

@Injectable({ providedIn: 'root' })
export class HierarchyService {
  private readonly http = inject(HttpClient);

  /** The authority and the zones. */
  top(): Promise<NodeEntry[]> {
    return firstValueFrom(this.http.get<NodeEntry[]>(`${API}/top`));
  }

  /** One page of the schemes (Projects), of one zone or all, by words. */
  projects(query: ListParams & { zoneCd?: number }): Promise<Page<NodeEntry>> {
    return firstValueFrom(
      this.http.get<Page<NodeEntry>>(`${API}/projects`, { params: { ...query } }),
    );
  }

  list(parent?: number): Promise<Listing> {
    const params = parent === undefined ? new HttpParams() : new HttpParams().set('parent', parent);
    return firstValueFrom(this.http.get<Listing>(API, { params }));
  }

  /** A new node under `parentCd`. */
  create(node: NodeFields & { parentCd: number }): Promise<{ cd: number }> {
    return firstValueFrom(this.http.post<{ cd: number }>(API, node));
  }

  update(cd: number, node: NodeFields): Promise<void> {
    return firstValueFrom(this.http.patch<void>(`${API}/${cd}`, node));
  }

  /** Nodes are never deleted: the node and everything below it become inactive. */
  deactivate(cd: number): Promise<void> {
    return firstValueFrom(this.http.post<void>(`${API}/${cd}/deactivate`, {}));
  }
}
