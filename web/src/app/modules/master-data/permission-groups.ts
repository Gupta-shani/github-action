import type { Permission } from './services/roles.service';

export interface ResourceGroup {
  code: string;
  name: string;
  actions: { code: string; name: string }[];
}

/** Permissions as the screens show them: by resource, with the actions of each, in the order given. */
export function groupPermissions(permissions: Permission[]): ResourceGroup[] {
  const resources = new Map<string, ResourceGroup>();
  for (const permission of permissions) {
    const resource = resources.get(permission.resource) ?? {
      code: permission.resource,
      name: permission.resourceName,
      actions: [],
    };
    resources.set(permission.resource, resource);
    resource.actions.push({ code: permission.code, name: permission.actionName });
  }
  return [...resources.values()];
}
