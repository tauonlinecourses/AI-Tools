export type {
  MbzVfs,
  MbzManifest,
  MbzSection,
  MbzActivity,
  MbzFileRef,
  BlobStore,
  MbzActivityContent,
} from "./types";
export {
  extract,
  detectArchiveKind,
  sha1Hex,
  vfsGet,
  vfsText,
  vfsListPrefix,
  type ArchiveKind,
} from "./extract";
export { buildManifest, buildMoodlePluginfileUrl } from "./parseStructure";
export {
  decodeSection,
  decodeFirstSections,
  decodeAllSections,
  makeResolveBlobUrl,
  type BlobUrlCache,
} from "./decodeSection";
export { buildFileIndex, resolvePluginfiles, decodeHtmlField } from "./resolvePluginfiles";
export { unescapeXmlEntities, textOf, xmlParser } from "./xml";
export {
  supportsHtmlLike,
  extractHtmlLikeRaw,
  HTML_FIELD_PREFERENCE,
} from "./decoders/htmlLike";
export {
  getTopLevelSections,
  getDelegatedSection,
  buildActivityNodes,
  sectionActivityCmids,
  sectionPending,
  subsectionPending,
  decodeSectionIdForActivity,
  collectSubsectionCmids,
  type CourseTreeNode,
} from "./courseTree";
export {
  vfsToMbz,
  patchXmlTagBody,
  patchActivityXmlField,
  patchSectionName,
  patchSectionSummary,
  patchSectionSequence,
  rebuildSequence,
  encodeVfsText,
  escapeXmlText,
} from "./write";
export {
  patchBackupManifest,
  patchSectionNumber,
  patchModuleSectionNumber,
  refreshArchiveIndex,
  type BackupManifestPatch,
} from "./manifest";
export {
  activityContextId,
  convertActivity,
  addGradeItem,
  createActivity,
  createSection,
  idAllocator,
  linkSharedFiles,
  type CreatableModule,
  type FileUse,
  type NewFile,
} from "./create";
export { createEmptyCourse, EMPTY_COURSE_HOME_SECTION_ID } from "./emptyCourse";
