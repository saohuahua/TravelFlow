import type { PolicyRule } from './protocol.ts';

export interface PolicyVersion {
  familyId: string;
  versionId: string;
  title: string;
  versionLabel: string;
  publishedAt: string;
  effectiveFrom: string;
  effectiveTo: string | null;
  departmentScoped?: boolean;
}

export interface PolicySource {
  versionId: string;
  anchorId: string;
  applicableOn: string;
  title?: string;
  versionLabel?: string;
}

export interface PolicyCell {
  levelLabel: string;
  cityLabel: string;
  amountFen: number;
}

export interface PolicySection {
  anchorId: string;
  title: string;
  text: string;
  cell?: PolicyCell;
}

export interface PolicyDocument extends PolicyVersion {
  sections: PolicySection[];
  markdown: string;
}

export interface PolicySnapshot {
  id: string;
  docVersionIds: string[];
  ruleSetId: string;
  indexRevision: string;
  contentHash: string;
}

export type PolicyCategory = PolicyRule['category'];

export interface EmployeeAllowanceItem {
  id: string;
  category: PolicyCategory;
  label: string;
  limitText: string;
  amountFen?: number;
  basis: string;
  departmentSpecific: boolean;
  source: PolicySource;
}

export interface EmployeeAllowances {
  snapshotId: string | null;
  department: string;
  level: string;
  effectiveDate: string;
  items: EmployeeAllowanceItem[];
}
