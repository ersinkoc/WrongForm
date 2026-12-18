export function ciApplicationArchive(imageId: string) {
  const {
    WRONGFORM_CI_APPLICATION_ARCHIVE_SHA256: archiveSha256,
    WRONGFORM_CI_APPLICATION_PREPARED_ID: preparedImageId,
    WRONGFORM_CI_APPLICATION_LOADED_ID: loadedImageId,
    GITHUB_SHA: headSha,
    GITHUB_RUN_ID: runId,
  } = process.env
  if (archiveSha256 === undefined && preparedImageId === undefined && loadedImageId === undefined) return undefined
  if (!archiveSha256 || !preparedImageId || !headSha || !runId || imageId !== loadedImageId) {
    throw new Error('The measured application image must match the verified CI application archive.')
  }
  return { archiveSha256, preparedImageId, loadedImageId, headSha, ciRunId: Number(runId) }
}
