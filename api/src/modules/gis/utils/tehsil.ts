/** The master data field whose code values are the tehsils. */
export const TEHSIL_FIELD = 'GIS002';

/** SQL for the name of the tehsil of a village (a gis.villages row aliased `village`); its code when that value was made inactive later. */
export const tehsilNameOf = (village: string): string =>
  `COALESCE((SELECT c.value FROM master.code_value c WHERE c.field_code = '${TEHSIL_FIELD}' AND c.code = ${village}.tehsil_code AND c.status = 'ACTIVE' LIMIT 1), ${village}.tehsil_code)`;
