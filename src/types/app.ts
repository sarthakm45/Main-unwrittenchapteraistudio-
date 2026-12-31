export type AdminRole = "primary" | "secondary";
export type SessionStatus = "created" | "active" | "completed" | "revoked" | "expired";
export type StorySlot = "main" | "yes_ending" | "no_ending";
export type DecisionChoice = "YES" | "NO";
export type ExploreStatus = "draft" | "published" | "hidden";

export interface ChapterMilestone {
  number: number;
  title: string;
  timestampSeconds: number;
  unlocksExplore: boolean;
}

export interface StorySlotPublic {
  available: boolean;
  durationSeconds: number | null;
  mimeType: string | null;
  updatedAt: string | null;
}

export interface StoryPublicConfig {
  slots: Record<StorySlot, StorySlotPublic>;
  decisionMode: "auto_tail" | "custom";
  decisionTailSeconds: number;
  decisionTimestampSeconds: number | null;
  chapters: ChapterMilestone[];
}

export interface VisitorSessionState {
  state: SessionStatus | "none";
  sessionId?: string;
  label?: string;
  expiresAt?: string;
  activatedAt?: string | null;
  completedAt?: string | null;
  currentWatchSeconds?: number;
  maxWatchSeconds?: number;
  completedChapters?: number[];
  exploreUnlocked?: boolean;
  decision?: DecisionChoice | null;
  decisionAt?: string | null;
  endingStartedAt?: string | null;
  message?: string;
}

export interface ExplorePublicExperience {
  id: string;
  slug: string;
  title: string;
  description: string;
  thumbnailUrl: string | null;
  mobileLayout: string;
  desktopLayout: string;
  sandboxUrl: string;
}

export interface ExplorePublicPayload {
  unlocked: boolean;
  completedCount: number;
  requiredCount: number;
  experiences: ExplorePublicExperience[];
}

export interface AdminUser {
  id: string;
  email: string;
  displayName: string;
  role: AdminRole;
}

export interface AdminViewingSession {
  id: string;
  label: string;
  notes: string;
  status: SessionStatus;
  createdByAdminId: string;
  createdAt: string;
  expiresAt: string;
  activatedAt: string | null;
  completedAt: string | null;
  revokedAt: string | null;
  revokedByAdminId: string | null;
  lastSeenAt: string | null;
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

export interface AdminStoryConfig {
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

export interface AdminExploreExperience {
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

export interface AdminDashboardPayload {
  sessionCounts: Record<SessionStatus | "total", number>;
  storySlots: Record<StorySlot, boolean>;
  exploreCounts: { total: number; published: number; draft: number; hidden: number };
  storageBytes: { story: number; explore: number };
  recentSessions: AdminViewingSession[];
  recentAudit: AuditEvent[];
  systemInfo: {
    adminAccountsConfigured: string;
    supabaseConfigured: boolean;
    faceApiConfigured: boolean;
    storageNotice: string;
  };
}
