import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import type { NodeEntry } from './hierarchy.service';
import type { ListParams, Page } from '../../../shared/paging';

/** A user placed at a zone or a Project. */
export interface DataAssignment {
  id: number;
  userId: number;
  userName: string;
  username: string;
  nodeCd: number;
  level: number;
  /** The names from the top of the hierarchy down to the node: its location. Empty when the node is no longer in the tree. */
  path: string[];
  /** The roles the user holds now. */
  roles: string[];
}

export interface AssignOptions {
  users: { id: number; name: string; username: string }[];
  /** The nodes of levels 1 to 3: the places a user can be given. */
  nodes: NodeEntry[];
  /** For levels 1 to 3: the name of the node type of that level, e.g. Authority, Zone, Project. */
  levelNames: string[];
}

const API = '/api/v1/data-assignments';

@Injectable({ providedIn: 'root' })
export class DataAssignmentService {
  private readonly http = inject(HttpClient);

  /** One page of the assignments in force, newest first; `node` keeps the users placed at it or below it. */
  list(query: ListParams & { node?: number }): Promise<Page<DataAssignment>> {
    return firstValueFrom(this.http.get<Page<DataAssignment>>(API, { params: { ...query } }));
  }

  /** The whole list (not one page) with the same node and search, as a CSV file. */
  csv(query: { q?: string; node?: number }): Promise<Blob> {
    return firstValueFrom(
      this.http.get(`${API}/export.csv`, { params: { ...query }, responseType: 'blob' }),
    );
  }

  options(): Promise<AssignOptions> {
    return firstValueFrom(this.http.get<AssignOptions>(`${API}/options`));
  }

  /** Places a user at a node; they get it and everything below it. */
  assign(userId: number, nodeCd: number): Promise<{ id: number }> {
    return firstValueFrom(this.http.post<{ id: number }>(API, { userId, nodeCd }));
  }

  /** Ends the assignment from now on; its history is kept. */
  end(id: number): Promise<void> {
    return firstValueFrom(this.http.post<void>(`${API}/${id}/end`, {}));
  }
}
