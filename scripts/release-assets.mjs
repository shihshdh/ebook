// Only let a public stable release with all matching assets enter the update feed.
export function verifyRelease(release, tag, sums) {
  if (release?.tag_name !== tag || release.draft !== false || release.prerelease !== false ||
      !/^v(0|[1-9]\d{0,8})(\.(0|[1-9]\d{0,8})){2}$/.test(tag)) {
    throw new Error('请先确认 ' + tag + ' 已作为正式版发布');
  }
  for (const [file, expected] of Object.entries(sums)) {
    const asset = release.assets?.find(a => a.name === file);
    if (asset?.state !== 'uploaded' || !(asset.size > 0)) throw new Error('未上传完成 ' + file);
    if (!/^[a-f0-9]{64}$/.test(expected) || asset.digest !== 'sha256:' + expected) {
      throw new Error(file + ' 的 GitHub 摘要与本地文件不一致，已停止更新清单');
    }
  }
}
