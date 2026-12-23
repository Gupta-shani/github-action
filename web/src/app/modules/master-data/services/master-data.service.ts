import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import type { ListParams, Page } from '../../../shared/paging';

export interface FieldValues {
  businessName: string;
  technicalName: string;
  domainCode?: string;
}

export interface Field {
  id: number;
  code: string;
  businessName: string;
  technicalName: string;
  domainCode: string | null;
}

export interface CodeValue {
  id: number;
  code: string;
  value: string;
}

const API = '/api/v1/master-data';
const fieldUrl = (code: string) => `${API}/fields/${encodeURIComponent(code)}`;

@Injectable({ providedIn: 'root' })
export class MasterDataService {
  private readonly http = inject(HttpClient);

  fields(query: ListParams): Promise<Page<Field>> {
    return firstValueFrom(this.http.get<Page<Field>>(`${API}/fields`, { params: { ...query } }));
  }

  /** Every field, A to Z, for the code values screen's field picker. */
  fieldChoices(): Promise<Field[]> {
    return firstValueFrom(this.http.get<Field[]>(`${API}/fields/choices`));
  }

  createField(field: FieldValues & { code: string }): Promise<void> {
    return firstValueFrom(this.http.post<void>(`${API}/fields`, field));
  }

  updateField(code: string, field: FieldValues): Promise<void> {
    return firstValueFrom(this.http.patch<void>(fieldUrl(code), field));
  }

  removeField(code: string): Promise<void> {
    return firstValueFrom(this.http.delete<void>(fieldUrl(code)));
  }

  codeValues(fieldCode: string, query: ListParams): Promise<Page<CodeValue>> {
    return firstValueFrom(
      this.http.get<Page<CodeValue>>(`${API}/code-values`, {
        params: { field: fieldCode, ...query },
      }),
    );
  }

  createCodeValue(codeValue: { fieldCode: string; code: string; value: string }): Promise<unknown> {
    return firstValueFrom(this.http.post(`${API}/code-values`, codeValue));
  }

  updateCodeValue(id: number, value: string): Promise<void> {
    return firstValueFrom(this.http.patch<void>(`${API}/code-values/${id}`, { value }));
  }

  removeCodeValue(id: number): Promise<void> {
    return firstValueFrom(this.http.delete<void>(`${API}/code-values/${id}`));
  }
}
