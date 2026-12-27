/**
 * 分类与标签管理页面
 *
 * 功能：
 * - 分类树列表、添加根分类/子分类、重命名、移动、删除（支持强制删除）
 * - 标签列表、搜索、添加、编辑、删除
 * - 变更后刷新共享状态，链接页筛选器会同步更新
 */

import type { Category, Tag } from "../../core/types";
import { loadSharedState, service } from "../shared/state";
import { escapeHtml, formatDate, showToast } from "../shared/utils";

// ========================
// 状态
// ========================

let allCategories: Category[] = [];
let allTags: Tag[] = [];
let categoryKeyword = "";
let tagKeyword = "";

let categoryModalMode: "create" | "edit" = "create";
let editingCategoryName: string | null = null;
let deletingCategoryName: string | null = null;
let categoryDeleteRequiresForce = false;

let editingTag: Tag | null = null;
let deletingTag: Tag | null = null;

let deleteCategoryToken = 0;
let initialized = false;

// ========================
// DOM
// ========================

function getElements() {
  return {
    categoryCount: document.getElementById("category-count")!,
    categorySearch: document.getElementById("category-search") as HTMLInputElement,
    addCategoryBtn: document.getElementById("add-category-btn") as HTMLButtonElement,
    categoriesTbody: document.getElementById("categories-tbody")!,

    tagCount: document.getElementById("tag-count")!,
    tagSearch: document.getElementById("tag-search") as HTMLInputElement,
    addTagBtn: document.getElementById("add-tag-btn") as HTMLButtonElement,
    tagsList: document.getElementById("tags-list")!,

    categoryModal: document.getElementById("category-modal")!,
    categoryModalTitle: document.getElementById("category-modal-title")!,
    categoryModalName: document.getElementById("category-modal-name") as HTMLInputElement,
    categoryModalParent: document.getElementById("category-modal-parent") as HTMLSelectElement,
    categoryModalStatus: document.getElementById("category-modal-status")!,
    categoryModalCancel: document.getElementById("category-modal-cancel") as HTMLButtonElement,
    categoryModalSave: document.getElementById("category-modal-save") as HTMLButtonElement,

    tagModal: document.getElementById("tag-modal")!,
    tagModalTitle: document.getElementById("tag-modal-title")!,
    tagModalName: document.getElementById("tag-modal-name") as HTMLInputElement,
    tagModalTitleInput: document.getElementById("tag-modal-title-input") as HTMLInputElement,
    tagModalStatus: document.getElementById("tag-modal-status")!,
    tagModalCancel: document.getElementById("tag-modal-cancel") as HTMLButtonElement,
    tagModalSave: document.getElementById("tag-modal-save") as HTMLButtonElement,

    categoryDeleteModal: document.getElementById("category-delete-modal")!,
    categoryDeleteName: document.getElementById("category-delete-name")!,
    categoryDeleteLinks: document.getElementById("category-delete-links")!,
    categoryDeleteChildren: document.getElementById("category-delete-children")!,
    categoryDeleteDeps: document.getElementById("category-delete-deps")!,
    categoryDeleteForce: document.getElementById("category-delete-force") as HTMLInputElement,
    categoryDeleteStatus: document.getElementById("category-delete-status")!,
    categoryDeleteCancel: document.getElementById("category-delete-cancel") as HTMLButtonElement,
    categoryDeleteConfirm: document.getElementById("category-delete-confirm") as HTMLButtonElement,

    tagDeleteModal: document.getElementById("tag-delete-modal")!,
    tagDeleteName: document.getElementById("tag-delete-name")!,
    tagDeleteCount: document.getElementById("tag-delete-count")!,
    tagDeleteStatus: document.getElementById("tag-delete-status")!,
    tagDeleteCancel: document.getElementById("tag-delete-cancel") as HTMLButtonElement,
    tagDeleteConfirm: document.getElementById("tag-delete-confirm") as HTMLButtonElement,
  };
}

let el: ReturnType<typeof getElements>;

// ========================
// 生命周期
// ========================

export async function init() {
  if (initialized) return;
  initialized = true;
  el = getElements();
  bindEvents();
}

export function enter() {
  void loadData();
}

export function leave() {
  closeCategoryModal();
  closeCategoryDelete();
  closeTagModal();
  closeTagDelete();
}

// ========================
// 数据加载
// ========================

async function loadData() {
  el.categoriesTbody.innerHTML =
    '<tr><td colspan="3" class="text-center text-muted py-4">加载中...</td></tr>';

  const data = await loadSharedState();
  allCategories = data.categories;
  allTags = data.tags;

  renderCategories();
  renderTags();
}

// ========================
// 分类渲染
// ========================

interface FlatCategory {
  category: Category;
  depth: number;
}

/** 按父子关系展开分类，保证子分类紧跟在父分类后面 */
function orderedCategories(): FlatCategory[] {
  const names = new Set(allCategories.map(cat => cat.name));
  const childrenMap = new Map<string, Category[]>();
  const roots: Category[] = [];

  for (const cat of allCategories) {
    const parentId = cat.parentId && names.has(cat.parentId) ? cat.parentId : "";
    if (!parentId) {
      roots.push(cat);
    } else {
      const list = childrenMap.get(parentId) || [];
      list.push(cat);
      childrenMap.set(parentId, list);
    }
  }

  const result: FlatCategory[] = [];
  const visited = new Set<string>();

  const walk = (list: Category[], depth: number) => {
    list
      .slice()
      .sort((a, b) => a.name.localeCompare(b.name, "zh-CN"))
      .forEach(cat => {
        if (visited.has(cat.name)) return;
        visited.add(cat.name);
        result.push({ category: cat, depth });
        walk(childrenMap.get(cat.name) || [], depth + 1);
      });
  };

  walk(roots, 0);

  // 理论上不会走到这里，但父分类缺失时仍把分类显示出来
  allCategories.forEach(cat => {
    if (!visited.has(cat.name)) {
      result.push({ category: cat, depth: 0 });
    }
  });

  return result;
}

function renderCategories() {
  el.categoryCount.textContent = String(allCategories.length);

  const keyword = categoryKeyword.trim().toLowerCase();
  const rows = orderedCategories().filter(({ category }) => {
    if (!keyword) return true;
    return (
      category.name.toLowerCase().includes(keyword) ||
      (category.parentId || "").toLowerCase().includes(keyword)
    );
  });

  if (rows.length === 0) {
    el.categoriesTbody.innerHTML =
      '<tr><td colspan="3" class="text-center text-muted py-4">暂无分类</td></tr>';
    return;
  }

  el.categoriesTbody.innerHTML = rows
    .map(({ category, depth }) => {
      const parent = category.parentId
        ? escapeHtml(category.parentId)
        : '<span class="text-muted">—</span>';
      const indent = depth > 0 ? '<span class="category-indent">└</span>' : "";

      return `
        <tr>
          <td class="category-name-cell" style="padding-left:${12 + depth * 18}px">
            ${indent}<span class="category-name">${escapeHtml(category.name)}</span>
          </td>
          <td>${parent}</td>
          <td class="text-end">
            <div class="btn-group btn-group-sm category-actions">
              <button class="btn btn-outline-secondary category-action" type="button"
                data-action="add-child" data-name="${escapeHtml(category.name)}">子分类</button>
              <button class="btn btn-outline-secondary category-action" type="button"
                data-action="edit" data-name="${escapeHtml(category.name)}">编辑</button>
              <button class="btn btn-outline-danger category-action" type="button"
                data-action="delete" data-name="${escapeHtml(category.name)}">删除</button>
            </div>
          </td>
        </tr>
      `;
    })
    .join("");
}

// ========================
// 标签渲染
// ========================

function renderTags() {
  el.tagCount.textContent = String(allTags.length);

  const keyword = tagKeyword.trim().toLowerCase();
  const tags = allTags.filter(tag => {
    if (!keyword) return true;
    return (
      tag.name.toLowerCase().includes(keyword) ||
      (tag.title || "").toLowerCase().includes(keyword)
    );
  });

  if (tags.length === 0) {
    el.tagsList.innerHTML =
      '<div class="text-center text-muted py-4">暂无标签</div>';
    return;
  }

  el.tagsList.innerHTML = tags
    .map(tag => `
      <div class="tag-item">
        <div class="tag-item-main">
          <div class="tag-item-name">${escapeHtml(tag.name)}</div>
          <div class="tag-item-title">
            ${tag.title ? escapeHtml(tag.title) : "无标题"}
            <span class="text-muted">· ${escapeHtml(formatDate(tag.createdAt))}</span>
          </div>
        </div>
        <div class="tag-item-actions">
          <button class="btn btn-outline-secondary tag-action" type="button"
            data-action="edit" data-id="${tag.id}">编辑</button>
          <button class="btn btn-outline-danger tag-action" type="button"
            data-action="delete" data-id="${tag.id}">删除</button>
        </div>
      </div>
    `)
    .join("");
}

// ========================
// 事件绑定
// ========================

function bindEvents() {
  el.addCategoryBtn.addEventListener("click", () => openCategoryModal("create"));

  el.categorySearch.addEventListener("input", () => {
    categoryKeyword = el.categorySearch.value;
    renderCategories();
  });

  el.categoriesTbody.addEventListener("click", e => {
    const btn = (e.target as HTMLElement).closest<HTMLButtonElement>(".category-action");
    if (!btn) return;

    const name = btn.dataset.name!;
    const action = btn.dataset.action;
    if (action === "add-child") {
      openCategoryModal("create", name);
    } else if (action === "edit") {
      const category = allCategories.find(cat => cat.name === name);
      if (category) openCategoryModal("edit", undefined, category);
    } else if (action === "delete") {
      void openCategoryDelete(name);
    }
  });

  el.addTagBtn.addEventListener("click", () => openTagModal());

  el.tagSearch.addEventListener("input", () => {
    tagKeyword = el.tagSearch.value;
    renderTags();
  });

  el.tagsList.addEventListener("click", e => {
    const btn = (e.target as HTMLElement).closest<HTMLButtonElement>(".tag-action");
    if (!btn) return;

    const id = Number(btn.dataset.id);
    const tag = allTags.find(item => item.id === id);
    if (!tag) return;

    if (btn.dataset.action === "edit") {
      openTagModal(tag);
    } else if (btn.dataset.action === "delete") {
      void openTagDelete(tag);
    }
  });

  // 分类编辑弹窗
  el.categoryModalCancel.addEventListener("click", closeCategoryModal);
  el.categoryModalSave.addEventListener("click", () => void saveCategory());
  el.categoryModal.addEventListener("click", e => {
    if (e.target === el.categoryModal) closeCategoryModal();
  });
  el.categoryModalName.addEventListener("keydown", e => {
    if (e.key === "Enter") {
      e.preventDefault();
      void saveCategory();
    }
  });

  // 分类删除弹窗
  el.categoryDeleteCancel.addEventListener("click", closeCategoryDelete);
  el.categoryDeleteForce.addEventListener("change", updateCategoryDeleteConfirm);
  el.categoryDeleteConfirm.addEventListener("click", () => void confirmCategoryDelete());
  el.categoryDeleteModal.addEventListener("click", e => {
    if (e.target === el.categoryDeleteModal) closeCategoryDelete();
  });

  // 标签编辑弹窗
  el.tagModalCancel.addEventListener("click", closeTagModal);
  el.tagModalSave.addEventListener("click", () => void saveTag());
  el.tagModal.addEventListener("click", e => {
    if (e.target === el.tagModal) closeTagModal();
  });
  for (const input of [el.tagModalName, el.tagModalTitleInput]) {
    input.addEventListener("keydown", e => {
      if (e.key === "Enter") {
        e.preventDefault();
        void saveTag();
      }
    });
  }

  // 标签删除弹窗
  el.tagDeleteCancel.addEventListener("click", closeTagDelete);
  el.tagDeleteConfirm.addEventListener("click", () => void confirmTagDelete());
  el.tagDeleteModal.addEventListener("click", e => {
    if (e.target === el.tagDeleteModal) closeTagDelete();
  });
}

// ========================
// 分类弹窗
// ========================

function openCategoryModal(
  mode: "create" | "edit",
  parentName?: string,
  category?: Category,
) {
  categoryModalMode = mode;
  editingCategoryName = category?.name ?? null;

  el.categoryModalTitle.textContent =
    mode === "edit"
      ? `编辑分类：${category?.name ?? ""}`
      : parentName
        ? `添加子分类（${parentName}）`
        : "添加分类";

  el.categoryModalName.value = category?.name ?? "";
  setStatus(el.categoryModalStatus, "");

  const exclude = category ? collectDescendants(category.name) : new Set<string>();
  if (category) exclude.add(category.name);

  el.categoryModalParent.replaceChildren();
  el.categoryModalParent.add(new Option("根级", ""));

  orderedCategories().forEach(({ category: item, depth }) => {
    if (exclude.has(item.name)) return;
    const prefix = depth > 0 ? `${"— ".repeat(depth)}` : "";
    el.categoryModalParent.add(new Option(`${prefix}${item.name}`, item.name));
  });

  // 父分类已不存在时仍保留原值，避免保存时被意外移到根级
  if (
    category?.parentId &&
    !allCategories.some(item => item.name === category.parentId)
  ) {
    el.categoryModalParent.add(
      new Option(`${category.parentId}（父分类已不存在）`, category.parentId),
    );
  }

  el.categoryModalParent.value = category?.parentId || parentName || "";

  showModal("category-modal");
  el.categoryModalName.focus();
  el.categoryModalName.select();
}

function closeCategoryModal() {
  hideModal("category-modal");
  editingCategoryName = null;
}

async function saveCategory() {
  const name = el.categoryModalName.value.trim();
  if (!name) {
    setStatus(el.categoryModalStatus, "分类名称不能为空", "invalid");
    el.categoryModalName.focus();
    return;
  }

  const parentName = el.categoryModalParent.value || null;
  if (parentName === name) {
    setStatus(el.categoryModalStatus, "父分类不能是自己", "invalid");
    return;
  }

  const isEdit = categoryModalMode === "edit";
  const oldName = editingCategoryName;

  el.categoryModalSave.disabled = true;
  el.categoryModalSave.textContent = "保存中...";

  try {
    if (!isEdit) {
      const result = await service.createCategory(name, parentName || undefined);
      if (!result.success) {
        setStatus(el.categoryModalStatus, `创建失败：${result.error || "未知错误"}`, "invalid");
        return;
      }
      closeCategoryModal();
      showToast(`分类 "${name}" 已创建`);
      await loadData();
      return;
    }

    if (!oldName) return;

    let currentName = oldName;
    if (name !== oldName) {
      const renameResult = await service.renameCategory(oldName, name);
      if (!renameResult.success) {
        setStatus(el.categoryModalStatus, `重命名失败：${renameResult.error || "未知错误"}`, "invalid");
        return;
      }
      currentName = name;
      editingCategoryName = name;
    }

    const original = allCategories.find(cat => cat.name === oldName);
    const originalParent = original?.parentId || null;
    if ((parentName || null) !== originalParent) {
      const moveResult = await service.moveCategory(currentName, parentName);
      if (!moveResult.success) {
        setStatus(el.categoryModalStatus, `移动失败：${moveResult.error || "未知错误"}`, "invalid");
        await loadData();
        return;
      }
    }

    closeCategoryModal();
    showToast("分类已更新");
    await loadData();
  } finally {
    el.categoryModalSave.disabled = false;
    el.categoryModalSave.textContent = "保存";
  }
}

/** 收集某分类的所有后代分类名 */
function collectDescendants(name: string): Set<string> {
  const result = new Set<string>();
  const visit = (parentName: string) => {
    allCategories
      .filter(cat => cat.parentId === parentName)
      .forEach(cat => {
        if (result.has(cat.name)) return;
        result.add(cat.name);
        visit(cat.name);
      });
  };
  visit(name);
  return result;
}

// ========================
// 分类删除
// ========================

async function openCategoryDelete(name: string) {
  deletingCategoryName = name;
  const token = ++deleteCategoryToken;

  el.categoryDeleteName.textContent = name;
  el.categoryDeleteLinks.textContent = "…";
  el.categoryDeleteChildren.textContent = String(
    allCategories.filter(cat => cat.parentId === name).length,
  );
  el.categoryDeleteDeps.style.display = "none";
  el.categoryDeleteForce.checked = false;
  el.categoryDeleteConfirm.disabled = true;
  setStatus(el.categoryDeleteStatus, "");

  showModal("category-delete-modal");

  const result = await service.getLinks({ category: name, limit: 1 });
  if (token !== deleteCategoryToken) return;

  const linkCount = result.success ? result.data?.total ?? 0 : 0;
  const childCount = allCategories.filter(cat => cat.parentId === name).length;
  const hasDeps = linkCount > 0 || childCount > 0;

  el.categoryDeleteLinks.textContent = String(linkCount);
  el.categoryDeleteChildren.textContent = String(childCount);
  el.categoryDeleteDeps.style.display = hasDeps ? "block" : "none";

  categoryDeleteRequiresForce = hasDeps;
  updateCategoryDeleteConfirm();
}

function closeCategoryDelete() {
  deleteCategoryToken++;
  deletingCategoryName = null;
  categoryDeleteRequiresForce = false;
  hideModal("category-delete-modal");
}

function updateCategoryDeleteConfirm() {
  el.categoryDeleteConfirm.disabled =
    categoryDeleteRequiresForce && !el.categoryDeleteForce.checked;
}

async function confirmCategoryDelete() {
  if (!deletingCategoryName) return;

  const name = deletingCategoryName;
  const force = categoryDeleteRequiresForce && el.categoryDeleteForce.checked;

  el.categoryDeleteConfirm.disabled = true;
  el.categoryDeleteConfirm.textContent = "删除中...";
  setStatus(el.categoryDeleteStatus, "");

  try {
    const result = await service.deleteCategory(name, force);
    if (!result.success) {
      setStatus(
        el.categoryDeleteStatus,
        `删除失败：${result.error || "未知错误"}`,
        "invalid",
      );
      return;
    }

    closeCategoryDelete();
    showToast("分类已删除");
    await loadData();
  } finally {
    el.categoryDeleteConfirm.textContent = "确认删除";
    if (deletingCategoryName === name) {
      updateCategoryDeleteConfirm();
    }
  }
}

// ========================
// 标签弹窗
// ========================

function openTagModal(tag?: Tag) {
  editingTag = tag ?? null;

  el.tagModalTitle.textContent = tag ? `编辑标签：${tag.name}` : "添加标签";
  el.tagModalName.value = tag?.name ?? "";
  el.tagModalTitleInput.value = tag?.title ?? "";
  setStatus(el.tagModalStatus, "");

  showModal("tag-modal");
  el.tagModalName.focus();
  el.tagModalName.select();
}

function closeTagModal() {
  hideModal("tag-modal");
  editingTag = null;
}

async function saveTag() {
  const name = el.tagModalName.value.trim();
  const title = el.tagModalTitleInput.value.trim();

  if (!name) {
    setStatus(el.tagModalStatus, "标签名称不能为空", "invalid");
    el.tagModalName.focus();
    return;
  }

  const isEdit = !!editingTag;
  el.tagModalSave.disabled = true;
  el.tagModalSave.textContent = "保存中...";

  try {
    const result = isEdit
      ? await service.updateTag(editingTag!.id, { name, title })
      : await service.createTag(name, title || undefined);

    if (!result.success) {
      setStatus(
        el.tagModalStatus,
        `保存失败：${result.error || "未知错误"}`,
        "invalid",
      );
      return;
    }

    closeTagModal();
    showToast(isEdit ? "标签已更新" : `标签 "${name}" 已创建`);
    await loadData();
  } finally {
    el.tagModalSave.disabled = false;
    el.tagModalSave.textContent = "保存";
  }
}

// ========================
// 标签删除
// ========================

async function openTagDelete(tag: Tag) {
  deletingTag = tag;

  el.tagDeleteName.textContent = tag.name;
  el.tagDeleteCount.textContent = "…";
  el.tagDeleteConfirm.disabled = true;
  setStatus(el.tagDeleteStatus, "");

  showModal("tag-delete-modal");

  const result = await service.getLinks({ tags: [tag.name], limit: 1 });
  if (deletingTag?.id !== tag.id) return;

  el.tagDeleteCount.textContent = result.success
    ? String(result.data?.total ?? 0)
    : "未知";
  el.tagDeleteConfirm.disabled = false;
}

function closeTagDelete() {
  deletingTag = null;
  hideModal("tag-delete-modal");
}

async function confirmTagDelete() {
  if (!deletingTag) return;

  const tag = deletingTag;
  el.tagDeleteConfirm.disabled = true;
  el.tagDeleteConfirm.textContent = "删除中...";
  setStatus(el.tagDeleteStatus, "");

  try {
    const result = await service.deleteTag(tag.id);
    if (!result.success) {
      setStatus(
        el.tagDeleteStatus,
        `删除失败：${result.error || "未知错误"}`,
        "invalid",
      );
      return;
    }

    closeTagDelete();
    showToast("标签已删除");
    await loadData();
  } finally {
    el.tagDeleteConfirm.textContent = "确认删除";
    if (deletingTag?.id === tag.id) {
      el.tagDeleteConfirm.disabled = false;
    }
  }
}

// ========================
// 通用
// ========================

function setStatus(
  element: HTMLElement,
  message: string,
  tone: "" | "invalid" | "valid" = "",
) {
  element.textContent = message;
  element.className = `json-editor-status${tone ? ` ${tone}` : ""}`;
}

function showModal(id: string) {
  document.getElementById(id)!.classList.add("show");
}

function hideModal(id: string) {
  document.getElementById(id)!.classList.remove("show");
}
