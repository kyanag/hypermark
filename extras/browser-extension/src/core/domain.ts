/**
 * 域名归一化（精确匹配，不做主域/子域通配）
 *
 * 仅统一大小写、去掉末尾点和 www. 前缀；
 * 例如 WWW.Example.COM. → example.com，a.example.com 保持原样。
 */
export function normalizeDomain(raw: string): string {
  return raw.trim().toLowerCase().replace(/\.$/, "").replace(/^www\./, "");
}
