export interface NavLeaf {
  label: string;
  path: string;
  /** The permission the API grants this page's data under; the entry is hidden without it. */
  permission?: string;
  /** Pages reached from this entry (its tabs): the entry stays highlighted, and its group open, on them. */
  tabs?: string[];
}

export interface NavItem extends NavLeaf {
  icon: string;
  /** The pages of a dropdown group. A group's own path only names it; it is not a page. */
  children?: NavLeaf[];
}

/** The side menu, one list without section headings: the daily pages at the top, then one dropdown per job, rarely changed setup last. */
export const NAV: NavItem[] = [
  { label: 'Dashboard', path: '', icon: 'M4 13h6V4H4zM14 20h6V4h-6zM4 20h6v-4H4z' },
  {
    label: 'Map',
    path: 'map',
    permission: 'gis_file.VIEW',
    icon: 'M3 6l6-2 6 2 6-2v14l-6 2-6-2-6 2zM9 4v14M15 6v14',
  },
  {
    label: 'GIS data',
    path: 'gis-data',
    icon: 'M12 3l9 5-9 5-9-5zM3 13l9 5 9-5M3 17l9 5 9-5',
    children: [
      { label: 'GIS files', path: 'files', permission: 'gis_file.VIEW' },
      { label: 'Villages', path: 'villages', permission: 'gis_village.VIEW' },
      { label: 'Layer styles', path: 'styles', permission: 'gis_style.UPDATE' },
      { label: 'Basemaps', path: 'basemaps', permission: 'gis_basemap.UPDATE' },
    ],
  },
  {
    label: 'Surveys',
    path: 'surveys',
    icon: 'M9 4h6a1 1 0 0 1 1 1v1H8V5a1 1 0 0 1 1-1zM8 6H6a1 1 0 0 0-1 1v13a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V7a1 1 0 0 0-1-1h-2M9 13l2 2 4-4',
    children: [
      {
        label: 'Surveyed Data',
        path: 'survey/plots',
        permission: 'survey.VIEW',
        tabs: ['survey/photos'],
      },
      { label: 'Data To review', path: 'survey/submissions', permission: 'survey.VIEW' },
      { label: 'Survey form', path: 'survey/form', permission: 'survey_form.VIEW' },
      // Change report, Plot changes, Surveyor activity and Survey log stay routed (survey.routes.ts), left out of the menu.
      {
        label: 'Configuration',
        path: 'survey/settings',
        permission: 'survey_review_mode.VIEW',
      },
    ],
  },
  {
    label: 'Master data',
    path: 'master-data',
    icon: 'M4 6c0-1.7 3.6-3 8-3s8 1.3 8 3-3.6 3-8 3-8-1.3-8-3zM4 6v6c0 1.7 3.6 3 8 3s8-1.3 8-3V6M4 12v6c0 1.7 3.6 3 8 3s8-1.3 8-3v-6',
    children: [
      { label: 'Schemes and zones', path: 'projects', permission: 'hierarchy_admin.VIEW' },
      { label: 'Fields', path: 'master-data/fields', permission: 'field_admin.VIEW' },
      {
        label: 'Code values',
        path: 'master-data/code-values',
        permission: 'code_value_admin.VIEW',
      },
      {
        label: 'Portal branding',
        path: 'master-data/branding',
        permission: 'portal_branding.UPDATE',
      },
    ],
  },
  {
    label: 'Users Management',
    path: 'users-and-access',
    icon: 'M16 20v-1a4 4 0 0 0-4-4H7a4 4 0 0 0-4 4v1M9.5 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zM21 20v-1a4 4 0 0 0-3-3.9M16 4.1a3.5 3.5 0 0 1 0 6.8',
    children: [
      { label: 'Users', path: 'users/list', permission: 'user_admin.VIEW' },
      {
        label: 'Role assignment',
        path: 'users/role-assignments',
        permission: 'role_assignment.VIEW',
      },
      {
        label: 'Access management',
        path: 'access-management',
        permission: 'data_assignment.VIEW',
      },
      { label: 'Access review', path: 'users/access-review', permission: 'access_review.VIEW' },
    ],
  },
  {
    label: 'Security',
    path: 'security-setup',
    icon: 'M12 3l8 3v6c0 4.5-3.2 8-8 9-4.8-1-8-4.5-8-9V6zM9 12l2 2 4-4',
    children: [
      { label: 'Roles', path: 'users/roles', permission: 'role_admin.VIEW' },
      {
        label: 'Resources',
        path: 'users/resources',
        permission: 'resource_admin.VIEW',
        tabs: ['users/resource-action-mapping'],
      },
      { label: 'Actions', path: 'users/actions', permission: 'action_admin.VIEW' },
      { label: 'Policies', path: 'users/policies', permission: 'policy_admin.VIEW' },
    ],
  },
];

/** Pages every signed-in user has that are not in the side menu (reached from the account menu), by path. */
export const ACCOUNT_PAGES: Record<string, string> = { profile: 'My profile' };

/** The menu entry (and its group) holding the page at this address: its own page, a tab, or a page below it. */
function entryOf(url: string): { group?: NavItem; leaf: NavLeaf; path: string } | undefined {
  const path = url.split(/[?#]/)[0]!.replace(/^\/+|\/+$/g, '');
  const matches = NAV.flatMap((item) =>
    (item.children ?? [item]).map((leaf) => ({ group: item.children ? item : undefined, leaf })),
  ).flatMap(({ group, leaf }) =>
    [leaf.path, ...(leaf.tabs ?? [])]
      .filter((page) => page === path || (page !== '' && path.startsWith(`${page}/`)))
      .map((page) => ({ group, leaf, page, path })),
  );
  return matches.sort((a, b) => b.page.length - a.page.length)[0];
}

/** The menu name of the page at this address (its own page, a tab or a page below it), for the audit trail; else the address. */
export function screenName(url: string): string {
  const path = url.split(/[?#]/)[0]!.replace(/^\/+|\/+$/g, '');
  return entryOf(url)?.leaf.label ?? ACCOUNT_PAGES[path] ?? `/${path}`;
}

/** Where the page sits in the menu, after Dashboard: its group (no link) and its entry (a link back to it). Empty for the dashboard. */
export function trail(url: string): { label: string; path?: string }[] {
  const entry = entryOf(url);
  if (!entry || entry.leaf.path === '') return [];
  return [
    ...(entry.group ? [{ label: entry.group.label }] : []),
    { label: entry.leaf.label, path: `/${entry.leaf.path}` },
  ];
}

/** The menu without the entries the role has no permission for, and without groups left empty. */
export function visibleNav(can: (permission: string) => boolean): NavItem[] {
  const allowed = (leaf: NavLeaf) => !leaf.permission || can(leaf.permission);
  return NAV.filter(allowed)
    .map((item) => (item.children ? { ...item, children: item.children.filter(allowed) } : item))
    .filter((item) => !item.children || item.children.length > 0);
}
