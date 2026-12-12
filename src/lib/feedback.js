// 由用户在 GitHub 确认发布。仅处理表单内容，不读取当前书、账户、网址或日志。
export function feedbackDraft(category, message, environment) {
  const description = message.trim();
  const summary = Array.from(description.split(/\r?\n/, 1)[0]).slice(0, 36).join('');
  const title = `[${category}] ${summary}`;
  const body = environment ? `${description}\n\n${environment}` : description;
  const url = new URL('https://github.com/shihshdh/ebook/issues/new');
  url.searchParams.set('title', title);
  url.searchParams.set('body', body);
  // 长中文内容编码后会超过部分原生浏览器的 URL 上限，保留完整的剪贴板版本。
  const needsPaste = url.href.length > 1900;
  if (needsPaste) url.searchParams.delete('body');
  return { url: url.href, needsPaste, body, text: title + '\n\n' + body };
}
