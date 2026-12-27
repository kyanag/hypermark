/**
 * 主构建配置（popup、background、admin）
 *
 * - popup / admin: HTML 入口，通过 <script type="module"> 加载 ESM
 * - background: service worker，manifest 中 type: "module" 声明为 ESM
 */
import { defineConfig } from "vite";
import { resolve } from "path";
import { copyFileSync, mkdirSync, existsSync, readFileSync, writeFileSync, unlinkSync, rmSync } from "fs";

// 生成最终的 manifest.json
function createManifest() {
  const pkg = JSON.parse(readFileSync(resolve(__dirname, "package.json"), "utf-8"));
  return {
    manifest_version: 3,
    name: "HyperMark",
    version: pkg.version,
    description: "网页收藏工具 - 一键标记和管理",
    icons: {
      "16": "icons/icon16.png",
      "48": "icons/icon48.png",
      "128": "icons/icon128.png",
    },
    permissions: ["activeTab", "storage", "tabs", "contextMenus", "notifications", "alarms"],
    host_permissions: ["<all_urls>"],
    action: {
      default_popup: "popup.html",
      default_icon: {
        "16": "icons/icon16.png",
        "48": "icons/icon48.png",
        "128": "icons/icon128.png",
      },
      default_title: "HyperMark",
    },
    background: {
      service_worker: "background.js",
      type: "module",
    },
    content_scripts: [
      {
        matches: ["<all_urls>"],
        js: ["content.js"],
        run_at: "document_idle",
      },
    ],
  };
}

// 构建后处理
function postBuildPlugin() {
  return {
    name: "hypermark-post-build",
    closeBundle() {
      if (!existsSync("dist")) mkdirSync("dist", { recursive: true });

      // 复制图标到 dist/icons
      if (!existsSync("dist/icons")) mkdirSync("dist/icons", { recursive: true });
      for (const size of [16, 48, 128]) {
        copyFileSync(`icons/icon${size}.png`, `dist/icons/icon${size}.png`);
        // 已收藏状态：蓝色实心星
        copyFileSync(`icons/icon${size}-marked.png`, `dist/icons/icon${size}-marked.png`);
      }

      // 清理不再需要的文件
      if (existsSync("dist/petite-vue.js")) {
        unlinkSync("dist/petite-vue.js");
      }
      if (existsSync("dist/alpine.min.js")) {
        unlinkSync("dist/alpine.min.js");
      }

      // 把 popup.html 移到 dist 根
      const srcHtml = "dist/src/popup/popup.html";
      const destHtml = "dist/popup.html";
      if (existsSync(srcHtml)) {
        let html = readFileSync(srcHtml, "utf-8");
        html = html.replace(/\.\.\/\.\.\//g, "");
        html = html.replace(/\.\.\/\.\.\/assets\//g, "assets/");
        html = html.replace('./popup.ts', './popup.js');
        writeFileSync(destHtml, html);
      }

      // 把 admin.html 移到 dist 根
      const srcAdminHtml = "dist/src/admin/admin.html";
      const destAdminHtml = "dist/admin.html";
      if (existsSync(srcAdminHtml)) {
        let html = readFileSync(srcAdminHtml, "utf-8");
        html = html.replace(/\.\.\/\.\.\//g, "");
        html = html.replace(/\.\.\/\.\.\/assets\//g, "assets/");
        html = html.replace('./admin.ts', './admin.js');
        writeFileSync(destAdminHtml, html);
      }

      // 删除 Vite 生成的中间 HTML 目录（根目录已生成修正后的 HTML）
      if (existsSync("dist/src")) {
        rmSync("dist/src", { recursive: true, force: true });
      }

      // 生成 manifest
      writeFileSync("dist/manifest.json", JSON.stringify(createManifest(), null, 2));
      console.log("Post-build: manifest generated, icons copied to dist/");
    },
  };
}

export default defineConfig({
  base: "./",
  build: {
    rollupOptions: {
      input: {
        popup: resolve(__dirname, "src/popup/popup.html"),
        background: resolve(__dirname, "src/background/background.ts"),
        admin: resolve(__dirname, "src/admin/admin.html"),
      },
      output: {
        entryFileNames: (chunkInfo) => {
          if (chunkInfo.name === "background") return "background.js";
          if (chunkInfo.name === "popup") return "popup.js";
          if (chunkInfo.name === "admin") return "admin.js";
          return "assets/[name]-[hash].js";
        },
        assetFileNames: "assets/[name]-[hash][extname]",
      },
    },
    outDir: "dist",
    emptyOutDir: false,
  },
  plugins: [postBuildPlugin()],
});
