import { z } from 'zod';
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

export interface PolicyMatrixCell {
  id: string;
  levelGroup: string;
  cityTier: 1 | 2 | null;
  cityLabel: string;
  v3Fen: number | null;
  v2Fen: number | null;
  diffFen: number | null;
  limitText: string;
  versionId: string;
  anchorId: string;
  departmentScoped: boolean;
}

export interface PolicyMatrixRow {
  id: string;
  category: PolicyCategory;
  label: string;
  unitLabel: string;
  cells: PolicyMatrixCell[];
}

export interface PolicyMatrixView {
  snapshotId: string | null;
  department: string;
  effectiveDate: string;
  rows: PolicyMatrixRow[];
}

export const PolicySimulationInputSchema = z.strictObject({
  category: z.enum(['hotel', 'flight', 'rail', 'taxi', 'meal']),
  subcategory: z.string().trim().min(1).max(32).optional(),
  cityTier: z.union([z.literal(1), z.literal(2)]).optional(),
  level: z.string().trim().min(1).max(16),
  serviceDate: z.iso.date(),
  checkOut: z.iso.date().optional(),
  amountFen: z.int().min(0).max(100_000_000),
});
export type PolicySimulationInput = z.infer<typeof PolicySimulationInputSchema>;

export interface PolicySimulationNight {
  date: string;
  capFen: number | null;
  versionId: string | null;
  anchorId: string | null;
}

export interface PolicySimulationResult {
  status: 'within_limit' | 'exceeds_limit' | 'allowed' | 'requires_approval' | 'needs_information' | 'conflicted' | 'missing_rule';
  capFen: number | null;
  totalCapFen: number | null;
  nightsCount: number;
  excessFen: number;
  deltaFen: number;
  unitLabel: string;
  explanation: string;
  sources: PolicySource[];
  nights?: PolicySimulationNight[];
}
export interface KnowledgeDocument {
  id: string;
  name: string;
  format: 'pdf' | 'docx' | 'md' | 'txt';
  addedAt: string;
  sourceUrl: string | null;
  downloadUrl: string;
}

export interface KnowledgeMatch {
  id: string;
  documentId: string;
  locator: string;
  text: string;
}

export interface KnowledgeResults {
  documents: KnowledgeDocument[];
  matches: KnowledgeMatch[];
}
