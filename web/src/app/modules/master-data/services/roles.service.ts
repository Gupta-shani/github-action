import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import type { ListParams, Page } from '../../../shared/paging';

export interface RoleValues {
  name: string;
  description: string;
  active: boolean;
  /** Mapping codes such as "gis_file.VIEW". */
  permissions: string[];
}

export interface Role extends Omit<RoleValues, 'description'> {
  id: number;
  code: string;
  description: string | null;
  system: boolean;
  /** Users who hold the role now. */
  users: number;
  /** Assigned at some time or named by a policy: it can only be made inactive. */
  used: boolean;
}

/** One thing a role can be allowed to do. */
export interface Permission {
  code: string;
  resource: string;
  resourceName: string;
  action: string;
  actionName: string;
}

/** A user who holds a role now, for the access review. */
export interface ReviewedUser {
  userId: number;
  userName: string;
  username: string;
  roles: string[];
  places: string | null;
  /** The earliest start of the roles held now. */
  since: string;
  lastSignIn: string | null;
}

/** What the roles of a user allow, on one resource. */
export interface EffectiveAccess {
  resource: string;
  actions: string[];
}

/** A user who holds a role now, and where they work. */
export interface RoleUser {
  assignmentId: number;
  userName: string;
  username: string;
  /** The places the Access management screen gives the user; a role has no place of its own. */
  places: string | null;
  from: string;
  until: string | null;
}

/** ACTIVE: in force now. REVOKED: ended, by a revoke or because its last day has passed. */
export type AssignmentStatus = 'ACTIVE' | 'REVOKED';

/** A row of the role assignment list: an assignment, now or in the past. */
export interface Assignment {
  id: number;
  userId: number;
  userName: string;
  username: string;
  roleCode: string;
  roleName: string;
  /** Where the user works now (Access management). */
  places: string | null;
  from: string;
  until: string | null;
  givenBy: string;
  status: AssignmentStatus;
  reason: string;
  note: string | null;
}

export interface AssignmentOptions {
  users: { id: number; name: string; username: string }[];
  roles: { id: number; code: string; name: string; permissions: string[] }[];
  /** What to call the resource and the action of a permission code. */
  resourceNames: Record<string, string>;
  actionNames: Record<string, string>;
}

export interface NewAssignment {
  userId: number;
  roleId: number;
  until?: string;
  reason: string;
}

const ROLES = '/api/v1/roles';
const ASSIGNMENTS = '/api/v1/role-assignments';
const REVIEW = '/api/v1/access-review';

/** Roles with their permissions, and who holds which role where. */
@Injectable({ providedIn: 'root' })
export class RolesService {
  private readonly http = inject(HttpClient);

  roles(query: ListParams): Promise<Page<Role>> {
    return firstValueFrom(this.http.get<Page<Role>>(ROLES, { params: { ...query } }));
  }

  permissions(): Promise<Permission[]> {
    return firstValueFrom(this.http.get<Permission[]>(`${ROLES}/permissions`));
  }

  /** One page of the users (in the person's area) who hold the role now, by name. */
  roleUsers(id: number, query: ListParams): Promise<Page<RoleUser>> {
    return firstValueFrom(
      this.http.get<Page<RoleUser>>(`${ROLES}/${id}/users`, { params: { ...query } }),
    );
  }

  createRole(role: RoleValues & { code: string }): Promise<unknown> {
    return firstValueFrom(this.http.post(ROLES, role));
  }

  updateRole(id: number, role: RoleValues): Promise<void> {
    return firstValueFrom(this.http.patch<void>(`${ROLES}/${id}`, role));
  }

  removeRole(id: number): Promise<void> {
    return firstValueFrom(this.http.delete<void>(`${ROLES}/${id}`));
  }

  /**
   * One page of users with their assignments of the status (all of a user's on the same page), by name; `total` counts
   * users. `userId` asks for that user only.
   */
  assignments(
    query: ListParams & { status: AssignmentStatus; userId?: number },
  ): Promise<Page<Assignment>> {
    return firstValueFrom(this.http.get<Page<Assignment>>(ASSIGNMENTS, { params: { ...query } }));
  }

  assignmentOptions(): Promise<AssignmentOptions> {
    return firstValueFrom(this.http.get<AssignmentOptions>(`${ASSIGNMENTS}/options`));
  }

  /** Gives a role to a user. It starts at once, and works where Access management places the user. */
  assign(assignment: NewAssignment): Promise<unknown> {
    return firstValueFrom(this.http.post(ASSIGNMENTS, assignment));
  }

  /** Ends an assignment now. It stays in the list as history. */
  revokeAssignment(id: number, reason: string): Promise<void> {
    return firstValueFrom(this.http.post<void>(`${ASSIGNMENTS}/${id}/revoke`, { reason }));
  }

  /** One page of the users who hold a role now; `unused`: only those not signed in for 90 days, or never. */
  accessReview(query: ListParams & { unused: boolean }): Promise<Page<ReviewedUser>> {
    return firstValueFrom(this.http.get<Page<ReviewedUser>>(REVIEW, { params: { ...query } }));
  }

  /** What the roles of a user allow, by resource. */
  effectiveAccess(userId: number): Promise<EffectiveAccess[]> {
    return firstValueFrom(this.http.get<EffectiveAccess[]>(`${REVIEW}/${userId}/effective`));
  }
}
