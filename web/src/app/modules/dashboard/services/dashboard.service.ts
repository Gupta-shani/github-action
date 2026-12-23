import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { t } from '../../../core/i18n';
import { type SurveyData, VILLAGES_GROUP } from '../dashboard.model';

export const DASHBOARD_API = '/api/v1/dashboard';
/** The API sends at most this many surveys, newest first (SURVEY_ROWS in its dashboard service). */
export const DASHBOARD_SURVEY_LIMIT = 20_000;

/**
 * What the dashboard shows: only the places the session works in (header) and what is below them. `truncated`: the year
 * had more surveys than the API sends, so only the newest are counted.
 */
export type DashboardData = SurveyData & { truncated: boolean };

@Injectable({ providedIn: 'root' })
export class DashboardService {
  private readonly http = inject(HttpClient);

  /** Zones, projects, and the surveys of the last year with their surveyors (only what the person may see). */
  async load(): Promise<DashboardData> {
    const data = await firstValueFrom(this.http.get<DashboardData>(DASHBOARD_API));
    // The villages' group is named by the page, in the page's language.
    return {
      ...data,
      zones: data.zones.map((zone) =>
        zone.id === VILLAGES_GROUP ? { ...zone, name: t('Villages') } : zone,
      ),
    };
  }
}
