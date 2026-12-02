# Antigravity Equation Copy

专为 **Google Antigravity Desktop（Windows / macOS / Linux）** 打造的公式剪贴板增强插件：解决直接复制 KaTeX 渲染公式时出现三倍重复碎字符（如 `u^(t)\hat{\mathbf{u}}(t)u^(t)`）及粘贴到 Microsoft Word 无法识别的问题，并自带独立配置面板。

> 采用无侵入 Sidecar + 只读复用 `DevToolsActivePort` CDP 架构：**不修改 `app.asar`**、不干扰客户端自动更新，可与 `antigravity-pulse`（`agy-context-dashboard`）等 Sidecar 插件共存。

---

## 核心功能

提供 **3 种可实时切换的复制输出模式**（点击公式右上角悬停按钮，或划选按 `Ctrl+C` 均生效）：

1. **Word 原生公式（MathML）** *(默认)*
   - 清理 KaTeX 的 `.katex-html`、`<semantics>`、`<annotation>`、`display`/`stretchy` 属性及导致 Word 出现 `[f()]` 虚线框的不可见运算符（`U+2061`–`U+2064`）；
   - 将所有非 ASCII 数学符号（如 `⋅` `U+22C5`、`∇`、`∂`）转义为纯 ASCII XML 十六进制实体（如 `&#x22C5;`），避免 Windows 中文版 GBK/CP936 剪贴板读取器（如 MathType 加载项）将其转成 `?`；
   - 复制单条公式时写入纯净 MathML 纯文本，粘贴到 Microsoft Word 正文可直接转换为原生可编辑公式（OMML）；若为整段正文 + 多条公式混选，则保留干净的纯文本 `$...$` / `$$...$$` 兜底。
2. **纯 LaTeX 源码（`latex`）**
   - 提取干净的原始 LaTeX 代码（无头尾 `$` 包裹），适合粘贴至 Word「`{} LaTeX`」公式框或 `.tex` 源码。
3. **`$` / `$$` 包裹 LaTeX（`wrapped`）**
   - 行内公式自动包 `$...$`，独立公式块自动包 `$$\n...\n$$`，适合 Markdown 笔记或 MathType「Toggle TeX」转换。

### 其他设置项
- **总开关**：随时启用或停用页面注入（停用时自动调用 `__agEqCopyDispose()` 清理事件监听器与悬浮节点）。
- **公式悬停一键复制按钮**：鼠标悬停在公式上时显示轻量浮标（按住 `Alt` 点击可在 `Word MathML` 与 `$$ LaTeX $$` 间临时切换）。
- **主题自适应**：直接绑定 Antigravity 宿主注入的 CSS 主题变量（`--background`、`--card`、`--foreground`、`--muted-foreground`、`--primary`），自动跟随深/浅色模式。

---

## 环境要求

1. **Node.js >= 22**（使用原生 `WebSocket` 与标准库，零第三方 npm 依赖）。
2. Antigravity 启动快捷方式需开启本地只读调试端口（例如已安装 `agy-context-dashboard` 时已自动配置）：
   ```text
   --remote-debugging-port=0 --remote-debugging-address=127.0.0.1
   ```

---

## 安装与管理

```bash
git clone https://github.com/gejrr/antigravity-equation-copy.git
cd antigravity-equation-copy

# 安装到 ~/.gemini/config/plugins/antigravity-equation-copy 并在 config.json 中启用
node manage.mjs install

# 查看安装状态、本地偏好与调试端口状态
node manage.mjs status

# 卸载并清理配置项
node manage.mjs uninstall
```

安装完成后，**重启一次 Antigravity**（或在扩展面板重启插件）即可在侧边/辅助栏打开 **Equation Copy** 配置界面。

---

## 测试

```bash
npm test
```

## 许可

[MIT](LICENSE)
