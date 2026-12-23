import { type SQL, sql } from 'drizzle-orm';

export type Assignment = {
  assignmentId: number;
  roleName: string;
  nodeName: string | null;
};

// The name of the place a row of master.places_in_force() (alias da) points at: the hierarchy node at its level, or a
// village (negative code). A place with no active name (deactivated) is named by its code, so a place never shows up
// empty or as every place.
const PLACE_NAME = `COALESCE(master.place_name(da.node_cd, da.node_level), '#' || da.node_cd)`;

/**
 * Where the user of a role assignment (alias ra) works: the places the Access management screen gives them now, by name.
 * A role carries no place of its own.
 */
export const PLACES = `(SELECT string_agg(DISTINCT ${PLACE_NAME}, ', ') FROM master.places_in_force(ra.user_id) da)`;

/** One place a session can be limited to: the business key of its master.data_assignment row, and its name. */
export type Place = { id: number; name: string };

/** The places of a user in force now, by id and name (all of them, or the one with this id): what a session can be limited to. */
export const placesOf = (userId: number, placeId?: number) =>
  sql<Place>`SELECT da.assignment_bk::int AS id, ${sql.raw(PLACE_NAME)} AS name FROM master.places_in_force(${userId}) da
              ${placeId === undefined ? sql`` : sql`WHERE da.assignment_bk = ${placeId}`} ORDER BY 2`;

/** The place a session (alias se) is limited to, while it is in force: id and name, or no row. The same rule as master.session_places(). */
export const SESSION_PLACE =
  sql.raw(`(SELECT da.assignment_bk::int AS id, ${PLACE_NAME} AS name
  FROM master.places_in_force(se.user_id) da WHERE da.assignment_bk = se.place_bk LIMIT 1)`);

/** A moment as the browser reads it (ISO 8601, UTC). */
export const iso = (moment: SQL) =>
  sql`to_char(${moment} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')`;

/** The columns of an Assignment, for queries that alias master.role_assignments as ra and master.roles as r. */
export const ASSIGNMENT_COLUMNS = sql.raw(
  `ra.assignment_id::int AS "assignmentId", r.role_name AS "roleName", ${PLACES} AS "nodeName"`,
);
