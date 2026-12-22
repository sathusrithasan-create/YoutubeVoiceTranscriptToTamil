import { relations } from 'drizzle-orm';
import {
  boolean,
  doublePrecision,
  index,
  integer,
  pgTable,
  serial,
  text,
  timestamp,
} from 'drizzle-orm/pg-core';

export const users = pgTable('users', {
  id: serial('id').primaryKey(),
  uid: text('uid').notNull().unique(),
  displayName: text('display_name').notNull(),
  email: text('email').notNull(),
  preferredLanguage: text('preferred_language').notNull().default('en'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const videos = pgTable(
  'videos',
  {
    id: text('id').primaryKey(),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    title: text('title').notNull(),
    sourceType: text('source_type').notNull(),
    sourceUrl: text('source_url'),
    youtubeId: text('youtube_id'),
    originalFilename: text('original_filename'),
    durationSeconds: doublePrecision('duration_seconds').notNull().default(0),
    primaryLanguage: text('primary_language').notNull().default('Auto-Detect'),
    sourceLanguagesJson: text('source_languages_json').notNull().default('[]'),
    tamilStyle: text('tamil_style').notNull().default('standard'),
    status: text('status').notNull().default('completed'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [index('idx_videos_user_created').on(table.userId, table.createdAt)],
);

export const audioFiles = pgTable('audio_files', {
  id: text('id').primaryKey(),
  videoId: text('video_id')
    .notNull()
    .references(() => videos.id, { onDelete: 'cascade' }),
  originalPath: text('original_path'),
  cleanedPath: text('cleaned_path'),
  sampleRate: integer('sample_rate'),
  channels: integer('channels'),
  codec: text('codec'),
  noiseReductionApplied: boolean('noise_reduction_applied').notNull().default(false),
  musicRemovalApplied: boolean('music_removal_applied').notNull().default(false),
  processingEngine: text('processing_engine').notNull().default('FFmpeg DSP'),
  originalWaveformJson: text('original_waveform_json').notNull().default('[]'),
  cleanedWaveformJson: text('cleaned_waveform_json').notNull().default('[]'),
  createdAt: text('created_at').notNull(),
});

export const transcripts = pgTable('transcripts', {
  id: text('id').primaryKey(),
  videoId: text('video_id')
    .notNull()
    .references(() => videos.id, { onDelete: 'cascade' }),
  passType: text('pass_type').notNull().default('merged'),
  detectedLanguagesJson: text('detected_languages_json').notNull().default('[]'),
  rawText: text('raw_text').notNull().default(''),
  createdAt: text('created_at').notNull(),
});

export const transcriptSegments = pgTable(
  'transcript_segments',
  {
    id: text('id').primaryKey(),
    videoId: text('video_id')
      .notNull()
      .references(() => videos.id, { onDelete: 'cascade' }),
    segmentId: integer('segment_id').notNull(),
    startTime: doublePrecision('start_time').notNull(),
    endTime: doublePrecision('end_time').notNull(),
    speakerId: text('speaker_id').notNull().default('Speaker 1'),
    sourceLanguage: text('source_language').notNull().default('English'),
    originalText: text('original_text').notNull(),
    confidence: doublePrecision('confidence'),
    verificationStatus: text('verification_status').notNull().default('verified'),
    notes: text('notes'),
  },
  (table) => [index('idx_segments_video_seg').on(table.videoId, table.segmentId)],
);

export const tamilTranslations = pgTable(
  'tamil_translations',
  {
    id: text('id').primaryKey(),
    videoId: text('video_id')
      .notNull()
      .references(() => videos.id, { onDelete: 'cascade' }),
    segmentId: integer('segment_id').notNull(),
    tamilText: text('tamil_text').notNull(),
    tamilStyle: text('tamil_style').notNull().default('standard'),
    editedByUser: boolean('edited_by_user').notNull().default(false),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [index('idx_tamil_video_seg').on(table.videoId, table.segmentId)],
);

export const translationJobs = pgTable(
  'translation_jobs',
  {
    jobId: text('job_id').primaryKey(),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    videoId: text('video_id'),
    title: text('title').notNull(),
    sourceType: text('source_type').notNull(),
    status: text('status').notNull(),
    progress: integer('progress').notNull().default(0),
    currentStageLabel: text('current_stage_label').notNull(),
    currentStageLabelTa: text('current_stage_label_ta').notNull(),
    chunksTotal: integer('chunks_total').notNull().default(1),
    chunksCompleted: integer('chunks_completed').notNull().default(0),
    passNumber: integer('pass_number').notNull().default(0),
    checkpointJson: text('checkpoint_json'),
    errorJson: text('error_json'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [index('idx_jobs_user_updated').on(table.userId, table.updatedAt)],
);

export const verificationReports = pgTable('verification_reports', {
  id: text('id').primaryKey(),
  videoId: text('video_id')
    .notNull()
    .unique()
    .references(() => videos.id, { onDelete: 'cascade' }),
  totalAudioDuration: doublePrecision('total_audio_duration').notNull(),
  processedAudioDuration: doublePrecision('processed_audio_duration').notNull(),
  detectedSpeechDuration: doublePrecision('detected_speech_duration').notNull(),
  totalSegments: integer('total_segments').notNull(),
  translatedSegmentCount: integer('translated_segment_count').notNull(),
  untranslatedSegmentCount: integer('untranslated_segment_count').notNull(),
  unclearSpeechSegments: integer('unclear_speech_segments').notNull(),
  reprocessedSegments: integer('reprocessed_segments').notNull().default(0),
  duplicateSegmentsRemoved: integer('duplicate_segments_removed').notNull().default(0),
  speechCoveragePercentage: doublePrecision('speech_coverage_percentage').notNull(),
  verificationStatus: text('verification_status').notNull(),
  accuracyDisclaimer: text('accuracy_disclaimer').notNull(),
  passesJson: text('passes_json').notNull(),
  createdAt: text('created_at').notNull(),
});

export const translationHistory = pgTable('translation_history', {
  id: text('id').primaryKey(),
  videoId: text('video_id')
    .notNull()
    .unique()
    .references(() => videos.id, { onDelete: 'cascade' }),
  userId: integer('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  pinned: boolean('pinned').notNull().default(false),
  lastOpenedAt: text('last_opened_at').notNull(),
});

export const userSettings = pgTable('user_settings', {
  userId: integer('user_id')
    .primaryKey()
    .references(() => users.id, { onDelete: 'cascade' }),
  settingsJson: text('settings_json').notNull(),
  updatedAt: text('updated_at').notNull(),
});

export const usersRelations = relations(users, ({ many, one }) => ({
  videos: many(videos),
  jobs: many(translationJobs),
  history: many(translationHistory),
  settings: one(userSettings, {
    fields: [users.id],
    references: [userSettings.userId],
  }),
}));

export const videosRelations = relations(videos, ({ one, many }) => ({
  owner: one(users, {
    fields: [videos.userId],
    references: [users.id],
  }),
  audioFiles: many(audioFiles),
  transcripts: many(transcripts),
  segments: many(transcriptSegments),
  tamilTranslations: many(tamilTranslations),
  verificationReport: one(verificationReports, {
    fields: [videos.id],
    references: [verificationReports.videoId],
  }),
  historyEntry: one(translationHistory, {
    fields: [videos.id],
    references: [translationHistory.videoId],
  }),
}));
