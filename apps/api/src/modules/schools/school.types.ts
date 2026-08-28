export interface TenantContext {
  readonly id: string;
  readonly name: string;
  readonly slug: string;
  readonly timezone: string;
}

export type ResolvableSchool = TenantContext;
