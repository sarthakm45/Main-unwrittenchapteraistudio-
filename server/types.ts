export type AdminRole = "primary" | "secondary";
export type SessionStatus = "created" | "active" | "completed" | "revoked" | "expired";
export type StorySlot = "main" | "yes_ending" | "no_ending";
export type DecisionChoice = "YES" | "NO";
export type ExploreStatus = "draft" | "published" | "hidden";

export interface AdminAccount {
  id: string;
  email: string;
  displayName: string;
  role: AdminRole;
  passwordSalt: string;
  passwordHash: string;
  createdAt: string;
  updatedAt: string;
}

export interface AdminSessionRecord {
  id: string;
  adminId: string;
  tokenHash: string;
  createdAt: string;
  expiresAt: string;
  lastSeenAt: string;
}

export interface ViewingSession {
  id: string;
  label: string;
  notes: string;
  passwordSalt: string;
  passwordHash: string;
  status: SessionStatus;
  createdByAdminId: string;
  createdAt: string;
  expiresAt: string;
  activatedAt: string | null;
  completedAt: string | null;
  revokedAt: string | null;
  revokedByAdminId: string | null;
  lastSeenAt: string | null;
  visitorTokenHash: string | null;
  maxWatchSeconds: number;
  currentWatchSeconds: number;
  completedChapters: number[];
  exploreUnlocked: boolean;
  exploreUnlockedAt: string | null;
  decision: DecisionChoice | null;
  decisionAt: string | null;
  endingStartedAt: string | null;
  userAgentSummary: string | null;
}

export interface StoryVideoVersion {
  id: string;
  slot: StorySlot;
  filename: string;
  originalName: string;
  mimeType: string;
  sizeBytes: number;
  durationSeconds: number | null;
  verifiedPlayback: boolean;
  uploadedByAdminId: string;
  uploadedAt: string;
  active: boolean;
  label: string;
}

export interface ChapterMilestone {
  number: number;
  title: string;
  timestampSeconds: number;
  unlocksExplore: boolean;
}

export interface StoryConfig {
  videos: Record<StorySlot, StoryVideoVersion[]>;
  decisionMode: "auto_tail" | "custom";
  decisionTailSeconds: number;
  decisionTimestampSeconds: number | null;
  chapters: ChapterMilestone[];
  updatedAt: string;
  updatedByAdminId: string | null;
}

export interface ExploreAsset {
  id: string;
  experienceId: string;
  filename: string;
  originalName: string;
  mimeType: string;
  sizeBytes: number;
  uploadedAt: string;
  kind: "thumbnail" | "asset";
}

export interface ExploreExperience {
  id: string;
  slug: string;
  title: string;
  description: string;
  status: ExploreStatus;
  displayOrder: number;
  thumbnailAssetId: string | null;
  html: string;
  css: string;
  js: string;
  mobileLayout: string;
  desktopLayout: string;
  animationConfig: string;
  assets: ExploreAsset[];
  createdByAdminId: string;
  createdAt: string;
  updatedAt: string;
  publishedAt: string | null;
}

export interface AuditEvent {
  id: string;
  actorType: "admin" | "visitor" | "system";
  actorId: string | null;
  actorLabel: string;
  action: string;
  entityType: "admin" | "session" | "story" | "explore" | "system";
  entityId: string | null;
  summary: string;
  metadata?: Record<string, string | number | boolean | null>;
  createdAt: string;
}

export interface StoreData {
  schemaVersion: number;
  admins: AdminAccount[];
  adminSessions: AdminSessionRecord[];
  viewingSessions: ViewingSession[];
  story: StoryConfig;
  exploreExperiences: ExploreExperience[];
  auditLogs: AuditEvent[];
}
