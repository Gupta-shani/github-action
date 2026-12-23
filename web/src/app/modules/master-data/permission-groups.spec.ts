import { groupPermissions } from './permission-groups';

describe('groupPermissions', () => {
  const permission = (resource: string, action: string) => ({
    code: `${resource}.${action}`,
    resource,
    resourceName: resource === 'gis_file' ? 'GIS files' : resource,
    action,
    actionName: action === 'VIEW' ? 'View' : action === 'EXPORT' ? 'Export' : action,
  });

  it('groups by resource, keeping the order it was given', () => {
    const groups = groupPermissions([
      permission('user_admin', 'VIEW'),
      permission('gis_file', 'VIEW'),
      permission('gis_file', 'EXPORT'),
    ]);
    expect(groups.map((group) => group.code)).toEqual(['user_admin', 'gis_file']);
    expect(groups[1]).toEqual({
      code: 'gis_file',
      name: 'GIS files',
      actions: [
        { code: 'gis_file.VIEW', name: 'View' },
        { code: 'gis_file.EXPORT', name: 'Export' },
      ],
    });
  });

  it('shows a code it has no name for as it is', () => {
    const [group] = groupPermissions([permission('parcel', 'SIGN')]);
    expect(group!.name).toBe('parcel');
    expect(group!.actions[0]!.name).toBe('SIGN');
  });
});
