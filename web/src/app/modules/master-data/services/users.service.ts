import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import type { ListParams, Page } from '../../../shared/paging';

export interface UserRow {
  id: number;
  username: string;
  employeeCode: string | null;
  fullName: string;
  createdAt: string;
  mobile: string | null;
  email: string | null;
  designation: string | null;
  status: 'PENDING' | 'ACTIVE' | 'LOCKED' | 'SUSPENDED' | 'DISABLED';
  roles: string | null;
  lastLoginAt: string | null;
}

export interface UserFields {
  fullName: string;
  employeeCode?: string;
  mobile: string;
  email?: string;
  designation?: string;
}

const API = '/api/v1/users';

@Injectable({ providedIn: 'root' })
export class UsersService {
  private readonly http = inject(HttpClient);

  /** One page of the users, newest first. */
  list(query: ListParams): Promise<Page<UserRow>> {
    return firstValueFrom(this.http.get<Page<UserRow>>(API, { params: { ...query } }));
  }

  create(user: UserFields & { username: string; password: string }): Promise<{ id: number }> {
    return firstValueFrom(this.http.post<{ id: number }>(API, user));
  }

  update(id: number, user: UserFields): Promise<void> {
    return firstValueFrom(this.http.patch<void>(`${API}/${id}`, user));
  }

  /** Users are never deleted: deactivating blocks login and ends their sessions. */
  setActive(id: number, active: boolean): Promise<void> {
    return firstValueFrom(
      this.http.post<void>(`${API}/${id}/${active ? 'activate' : 'deactivate'}`, {}),
    );
  }

  resetPassword(id: number, password: string): Promise<void> {
    return firstValueFrom(this.http.post<void>(`${API}/${id}/reset-password`, { password }));
  }
}
