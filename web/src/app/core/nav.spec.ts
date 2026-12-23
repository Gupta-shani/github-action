import { NAV, screenName, trail, visibleNav } from './nav';

describe('navigation', () => {
  const leaves = NAV.flatMap((item) => item.children ?? [item]);

  it('gives every destination its own path', () => {
    const paths = leaves.map((l) => l.path);
    expect(new Set(paths).size).toBe(paths.length);
  });

  it('hides entries the role has no permission for, and groups left empty', () => {
    const labels = (can: (p: string) => boolean) => visibleNav(can).map((i) => i.label);
    expect(labels(() => false)).not.toContain('Users Management');
    expect(labels((p) => p === 'user_admin.VIEW')).toContain('Users Management');
    const group = visibleNav((p) => p === 'user_admin.VIEW').find(
      (item) => item.label === 'Users Management',
    );
    expect(group?.children?.map((child) => child.label)).toEqual(['Users']);
    expect(labels(() => false)).not.toContain('Master data');
    expect(labels((p) => p === 'field_admin.VIEW')).toContain('Master data');
    expect(labels(() => false)).toContain('Dashboard');
  });

  it('reaches Resource Action Mapping through the Resources entry, not a menu entry of its own', () => {
    const group = NAV.find((item) => item.label === 'Security');
    expect(group?.children?.map((child) => child.path)).not.toContain(
      'users/resource-action-mapping',
    );
    expect(group?.children?.find((child) => child.path === 'users/resources')?.tabs).toEqual([
      'users/resource-action-mapping',
    ]);
  });

  it('names the screen of an address by its menu entry, for the audit trail', () => {
    expect(screenName('/')).toBe('Dashboard');
    expect(screenName('/users/list?page=2')).toBe('Users');
    expect(screenName('/master-data/code-values')).toBe('Code values');
    expect(screenName('/users/resource-action-mapping')).toBe('Resources');
    expect(screenName('/map?dataset=4')).toBe('Map');
    expect(screenName('/login')).toBe('/login');
    // Reached from the account menu, not the side menu.
    expect(screenName('/profile')).toBe('My profile');
  });

  it('gives the menu trail of a page, its tabs and the pages below it', () => {
    expect(trail('/')).toEqual([]);
    expect(trail('/map?zone=1')).toEqual([{ label: 'Map', path: '/map' }]);
    expect(trail('/users/list')).toEqual([
      { label: 'Users Management' },
      { label: 'Users', path: '/users/list' },
    ]);
    expect(trail('/users/resource-action-mapping')).toEqual([
      { label: 'Security' },
      { label: 'Resources', path: '/users/resources' },
    ]);
    expect(trail('/survey/plots/12')).toEqual([
      { label: 'Surveys' },
      { label: 'Surveyed Data', path: '/survey/plots' },
    ]);
    expect(trail('/profile')).toEqual([]);
  });
});
