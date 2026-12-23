import type { Routes } from '@angular/router';
import { permissionGuard } from '../../core/permission.guard';

/** What the rest of the portal is built on: the project hierarchy, fields and their code values, the users, and everything that decides access: actions, resources, permissions, roles, who holds them, and policies. */
export const MASTER_DATA_ROUTES: Routes = [
  {
    path: 'projects',
    canActivate: [permissionGuard],
    data: { permission: 'hierarchy_admin.VIEW' },
    loadComponent: () => import('./hierarchy/hierarchy').then((m) => m.Hierarchy),
  },
  {
    path: 'access-management',
    canActivate: [permissionGuard],
    data: { permission: 'data_assignment.VIEW' },
    loadComponent: () =>
      import('./data-assignment/data-assignment').then((m) => m.DataAssignmentPage),
  },
  {
    path: 'master-data/fields',
    canActivate: [permissionGuard],
    data: { permission: 'field_admin.VIEW' },
    loadComponent: () => import('./fields/fields').then((m) => m.Fields),
  },
  {
    // The portal's logo, names and sign-in background.
    path: 'master-data/branding',
    canActivate: [permissionGuard],
    data: { permission: 'portal_branding.UPDATE' },
    loadComponent: () => import('./branding/branding').then((m) => m.BrandingPage),
  },
  {
    path: 'master-data/code-values',
    canActivate: [permissionGuard],
    data: { permission: 'code_value_admin.VIEW' },
    loadComponent: () => import('./code-values/code-values').then((m) => m.CodeValues),
  },
  {
    path: 'users/list',
    canActivate: [permissionGuard],
    data: { permission: 'user_admin.VIEW' },
    loadComponent: () => import('./users/users').then((m) => m.Users),
  },
  {
    path: 'users/actions',
    canActivate: [permissionGuard],
    data: { permission: 'action_admin.VIEW' },
    loadComponent: () => import('./actions/actions').then((m) => m.Actions),
  },
  {
    path: 'users/resources',
    canActivate: [permissionGuard],
    data: { permission: 'resource_admin.VIEW' },
    loadComponent: () => import('./resources/resources').then((m) => m.Resources),
  },
  {
    path: 'users/resource-action-mapping',
    canActivate: [permissionGuard],
    data: { permission: 'resource_action_mapping_admin.VIEW' },
    loadComponent: () =>
      import('./resource-action-mapping/resource-action-mapping').then(
        (m) => m.ResourceActionMapping,
      ),
  },
  {
    path: 'users/policies',
    canActivate: [permissionGuard],
    data: { permission: 'policy_admin.VIEW' },
    loadComponent: () => import('./policies/policies').then((m) => m.Policies),
  },
  {
    path: 'users/roles',
    canActivate: [permissionGuard],
    data: { permission: 'role_admin.VIEW' },
    loadComponent: () => import('./roles/roles').then((m) => m.Roles),
  },
  {
    path: 'users/access-review',
    canActivate: [permissionGuard],
    data: { permission: 'access_review.VIEW' },
    loadComponent: () => import('./access-review/access-review').then((m) => m.AccessReview),
  },
  {
    path: 'users/role-assignments',
    canActivate: [permissionGuard],
    data: { permission: 'role_assignment.VIEW' },
    loadComponent: () =>
      import('./role-assignments/role-assignments').then((m) => m.RoleAssignments),
  },
];
