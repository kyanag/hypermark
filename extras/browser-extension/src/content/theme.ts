/**
 * Content 组件共享主题
 *
 * tokens.css 以 ?inline 方式引入，注入到 Shadow DOM 的 <style> 中。
 * 在 Shadow DOM 里 :host 规则生效，:root 规则不匹配，因此同一份文件
 * 既能给 popup 等普通页面用，也能给内容脚本用。
 */

import tokensCss from "../styles/tokens.css?inline";

/** 统一设计令牌（注入 Shadow DOM 后由 :host 生效） */
export const HM_UI_TOKENS: string = tokensCss;
