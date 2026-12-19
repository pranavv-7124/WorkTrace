export const ORG_ROLES = ['ORG_ADMIN', 'MANAGER', 'TEAM_LEAD', 'EMPLOYEE', 'VIEWER'] as const;
export type OrgRole = (typeof ORG_ROLES)[number];

const rank: Record<OrgRole, number> = { ORG_ADMIN: 5, MANAGER: 4, TEAM_LEAD: 3, EMPLOYEE: 2, VIEWER: 1 };

/** True when `actual` is at least as privileged as `required`. */
export const hasRole = (actual: OrgRole, required: OrgRole) => rank[actual] >= rank[required];
