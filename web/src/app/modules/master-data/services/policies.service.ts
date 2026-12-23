import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import type { ListParams, Page } from '../../../shared/paging';
import type { AttributeType } from '../policies/policy-rule';

export interface PolicyVersion {
  id: number;
  no: number;
  status: 'ACTIVE' | 'RETIRED';
  condition: unknown;
  obligations: { mask_columns?: string[]; max_rows?: number };
  author: string;
  reason: string;
}

export interface Policy {
  id: number;
  code: string;
  name: string;
  description: string | null;
  /** DENY refuses when the rule is true, REQUIRE refuses unless it is true. */
  effect: 'DENY' | 'REQUIRE';
  permission: string | null;
  roleName: string | null;
  userName: string | null;
  nodeName: string | null;
  /** Newest first. */
  versions: PolicyVersion[];
}

export interface PolicyOptions {
  attributes: { key: string; type: AttributeType }[];
  /** Active permissions, each with the columns of the record a rule about it may read. */
  permissions: { code: string; attributes: string[] }[];
  roles: { id: number; name: string }[];
  users: { id: number; name: string; username: string }[];
  nodes: { cd: number; level: number; path: string[] }[];
}

export interface NewPolicy {
  code: string;
  name: string;
  description: string;
  effect: 'DENY' | 'REQUIRE';
  permission?: string;
  roleId?: number;
  userId?: number;
  nodeCd?: number;
}

export interface NewVersion {
  condition: Record<string, unknown>;
  maskColumns: string[];
  maxRows?: number;
  reason: string;
}

const API = '/api/v1/policies';

/** Policies: extra rules that can only take access away, each with versions; a saved version is in force at once. */
@Injectable({ providedIn: 'root' })
export class PoliciesService {
  private readonly http = inject(HttpClient);

  list(query: ListParams & { id?: number }): Promise<Page<Policy>> {
    return firstValueFrom(this.http.get<Page<Policy>>(API, { params: { ...query } }));
  }

  options(): Promise<PolicyOptions> {
    return firstValueFrom(this.http.get<PolicyOptions>(`${API}/options`));
  }

  create(policy: NewPolicy): Promise<{ id: number }> {
    return firstValueFrom(this.http.post<{ id: number }>(API, policy));
  }

  /** Saves the rule as the next version of the policy. It is in force at once and the one before it is retired. */
  addVersion(policyId: number, version: NewVersion): Promise<unknown> {
    return firstValueFrom(this.http.post(`${API}/${policyId}/versions`, version));
  }

  /** Switches the policy off by retiring its active version. */
  retire(versionId: number, reason: string): Promise<void> {
    return firstValueFrom(this.http.post<void>(`${API}/versions/${versionId}/retire`, { reason }));
  }
}
