# AQNU 教务评教一键助手

> 安庆师范大学教务系统学生端评教页面的 Tampermonkey / Violentmonkey 用户脚本。

<p align="center">
  <img src="docs/screenshots/detail-confirm.png" width="760" alt="详情页选择档位并二次确认">
</p>

## 简介

针对 `jwxt.aqnu.edu.cn` 学生端评教页面（`/evaluation-student-frontend/`）的辅助脚本。脚本会在页面右下角注入一个小面板：

- 在**评教详情页**（`#/tSurvey/:id`）可以选择「满分」或「低分」两个档位，一键填完并提交；
- 在**按任务评教页**（`#/byTask`）可以一键把当前学期所有待评任务提交为满分；
- 自带限速与限流重试，避免短时间批量提交被判「访问太过频繁」；
- 复用当前页面登录态（`document.cookie` 里的 `student_evaluation_token`），不读取、不保存、不上传账号密码。

## 功能特性

- **双档位一键评教**：满分档（五星 / 非常满意 / 评语「夯爆了」）与低分档（半星 / 非常不满意 / 评语「拉完了」）。
- **批量满分**：自动读取当前学期所有待评任务，逐个提交，跳过已完成 / 不在开放时间的任务。
- **限速 + 自动重试**：每个任务之间间隔 7 秒；遇到「访问太过频繁」按 10 / 20 / 40 / 60 秒自动等待重试。
- **二次确认**：每次提交前都会弹出确认框，显示课程 / 教师、档位与评语。
- **任务匹配兜底**：详情页 URL 里丢失 `taskId` 时，会从当前学期任务中按问卷 ID 匹配；匹配到多个任务时弹出下拉选择。
- **路由自动切换**：页面用 `history.pushState` 切换路由，脚本轮询 `location.hash`，从列表点进详情后右下角面板会自动切换按钮。
- **无第三方依赖**：纯原生 JavaScript，不加载外部资源，数据只请求学校教务系统自身接口。

## 界面截图

### 详情页：选择档位 + 二次确认

![详情页选择档位并二次确认](docs/screenshots/detail-confirm.png)

### 按任务评教：一键全部满分

![按任务评教页批量确认](docs/screenshots/batch-confirm.png)

### 批量提交进度与限速提示

<img src="docs/screenshots/batch-progress.png" width="462" alt="批量提交限速进度">

### 低分档提交后的结果页示例

![低分档评教结果示例](docs/screenshots/result-low.png)

## 安装

> 浏览器要求：Edge / Chrome 桌面版（需安装 Tampermonkey 或 Violentmonkey）。手机浏览器不支持用户脚本。

### 方式一：Greasy Fork（推荐）

脚本发布到 Greasy Fork 后，可直接从脚本页点击「安装此脚本」：

- Greasy Fork 页面：<https://greasyfork.org/zh-CN/scripts/612482-aqnu-%E6%95%99%E5%8A%A1%E8%AF%84%E6%95%99%E4%B8%80%E9%94%AE%E5%8A%A9%E6%89%8B>



### 方式二：GitHub Raw 安装

1. 浏览器安装 [Tampermonkey](https://www.tampermonkey.net/) 或 [Violentmonkey](https://violentmonkey.github.io/)。
   - 新版 Edge / Chrome 如提示扩展需要权限，请在扩展管理页打开「允许用户脚本 / 开发人员模式」。
2. 打开脚本直链：<https://raw.githubusercontent.com/MashiroKanon15684/aqnu-auto-eval/main/aqnu-auto-eval.user.js>，油猴会弹出安装页，点击「安装」。

### 方式三：手动安装

1. 点击油猴图标 →「添加新脚本」；
2. 删除编辑器里默认模板，把 `aqnu-auto-eval.user.js` 的全部内容粘贴进去；
3. `Ctrl + S` 保存，确认脚本处于启用状态。

安装完成后，**登录教务系统**并打开学生端评教页面，右下角出现「一键评教」面板即生效。

## 使用说明

### 单个评教（详情页）

1. 进入「按任务评教」页面，点击某个未完成任务的课程 / 教师名称，进入评教详情页（路由形如 `#/tSurvey/41`）。
2. 右下角面板会出现两个按钮：
   - **满分 · 五星 / 非常满意 / 夯爆了**
   - **低分 · 半星 / 非常不满意 / 拉完了**
3. 点击档位按钮 → 确认课程 / 教师与评语 → 点「确定」提交。提交成功后会自动跳回「按任务评教」页面。

> 直接刷新或手动打开 `#/tSurvey/41` 时，原页面本身不保留 `taskId`。脚本会自动在当前学期任务中按问卷 ID 匹配；若对应多个课程 / 教师，会弹出一个下拉框让你选择具体任务。

### 批量评教（按任务评教页）

1. 打开 `https://jwxt.aqnu.edu.cn/evaluation-student-frontend/#/byTask`。
2. 点击右下角面板的 **⚡ 一键全部满分**。
3. 确认框会列出本次要提交的待评任务，确认后脚本逐个提交：
   - 每评完一个等待 7 秒，面板显示倒计时；
   - 遇到「访问太过频繁」自动按 10 / 20 / 40 / 60 秒等待重试（最多 4 次）；
   - 结束后显示成功 / 失败数量与失败原因，可点「刷新页面查看结果」。

> 已提交的任务不会重复提交，失败的任务可以刷新后再次点击「一键全部满分」重跑。

### 两个档位的具体规则

| 题型 | 满分档 | 低分档 |
| --- | --- | --- |
| 打分题（星星 / 表情 / 点赞） | 拉满最大星级 | 0.5 星（半星） |
| 单选题 | 选最高分选项；优先「非常满意 / 同意 / 愿意 / 符合 / 支持 / 有帮助」等 | 选最低分选项；优先「非常不满意 / 不同意 / 不愿意 / 不符合 / 不支持 / 反对」等 |
| 多选题 | 选分数最高、不超过最多可选数量的选项 | 选分数最低的 1 项 |
| 填空题「你对本课程的其他评价和意见（请直接列出）」（第 21 题） | `夯爆了` | `拉完了` |
| 其他必填填空题 | `无` | `无` |
| 附件上传题 | 不支持自动填写（必填时会报错并跳过） | 同左 |

补充说明：

- 选项带有分值时，优先按分值取最高 / 最低；没有分值或分值相同时，再按选项名称词表判断，并用否定词兜底，不依赖选项排列顺序。
- 第 21 题通过 `indexNo === 21`、显示序号 21 或标题关键词（`其他评价` / `意见和建议`）识别。
- 评教提交后通常不可修改，点「确定」前请看清确认框内容。

## 配置

脚本顶部有几个可以直接改的常量（改完保存即可，无需其他构建步骤）：

```js
// 批量提交的限速配置：每个任务之间间隔 7 秒；触发「访问太过频繁」时按下面时长依次等待重试
var SUBMIT_GAP_MS = 7000;
var RETRY_WAITS = [10000, 20000, 40000, 60000];

var PRESET = {
  full: { label: '满分（五星 / 非常满意）', text: '夯爆了' },
  low:  { label: '低分（半星 / 非常不满意）', text: '拉完了' }
};
```

- 如果服务器限流更严：把 `SUBMIT_GAP_MS` 调大（如 `10000` 或 `15000`）。
- 想改评语：修改 `PRESET.full.text` / `PRESET.low.text`。

## 工作原理

1. 脚本不通过模拟点击网页 DOM 填表，而是直接复用当前前端使用的接口（与页面「提交」按钮发出的请求字段完全一致）：
   - `GET /evaluation-student-backend/api/v1/evaluation/survey/{surveyId}` 获取问卷结构；
   - `GET /evaluation-student-backend/api/v1/evaluation/base/current-semester` / `GET /student/summative-evaluation/task/semester/{semesterId}` 获取当前学期待评任务；
   - `POST /evaluation-student-backend/api/v1/student/summative-evaluation/result`（`multipart/form-data`）提交评教答案。
2. 鉴权：前端用 js-cookie 把登录 token 写在 `document.cookie` 的 `student_evaluation_token` 中；脚本读取该 cookie 放入 `Authorization` 请求头，并携带同源 cookie（`credentials: 'include'`）。
3. 题目作答：按题型（单选 / 多选 / 打分 / 填空 / 组合填空 / 附件）生成与原页面相同结构的答案对象，并按原页面方式组装 FormData。
4. 页面切换检测：Vue Router 的 hash 模式用 `history.pushState` 切换路由，不会触发 `hashchange`，所以脚本每 250ms 检查一次 `location.hash` 来重绘面板。

## 常见问题

**Q：右下角没有出现面板，或从列表点进详情后面板还是旧按钮？**

- 确认油猴扩展和脚本都已启用、当前地址是 `/evaluation-student-frontend/` 下的页面；首次安装后需要刷新一次页面。
- 若旧版脚本出现不自动切换的问题，请更新到 1.0.2 及以上版本（已加入路由轮询）。

**Q：点按钮提示「登录状态已失效，请重新登录后刷新页面」（HTTP 401）？**

- 登录已过期，重新登录教务系统后刷新页面即可。
- 1.0.1 之前版本错误地从 localStorage 取 token，升级到新版即可。

**Q：提示「访问太过频繁，休息，休息一下!」？**

- 1.0.4 起批量提交默认每个间隔 7 秒，并内置限流重试；如果仍然触发，说明该校限流窗口更长，把 `SUBMIT_GAP_MS` 调到 10000～15000 再试。
- 失败的任务会出现在面板底部失败清单中，刷新后可以再次点「一键全部满分」重跑，已完成的会自动跳过。

**Q：详情页提示「当前学期没找到该问卷对应的待评任务」？**

- 当前任务可能已提交、不在开放时间，或直接从旧链接打开且学期不匹配。请从「按任务评教」页面点击课程 / 教师进入。

**Q：会不会上传我的账号、Cookie 或评教内容到第三方？**

- 不会。脚本只向 `jwxt.aqnu.edu.cn` 自身接口发请求，没有外部请求、统计或遥测。

**Q：评教提交错了能改吗？**

- 一般不能。教务系统提交后通常不提供修改入口，请在确认框中核对档位与评语后再点确定。

## 目录结构

```text
.
├── aqnu-auto-eval.user.js     # 用户脚本（Tampermonkey / Greasy Fork 用）
├── README.md                  # 项目说明
├── PUBLISHING.md              # 发布到 GitHub / Greasy Fork 的步骤
├── CHANGELOG.md               # 更新日志
├── LICENSE                    # MIT 许可证
└── docs/
    └── screenshots/           # README 截图
```

## 更新日志

见 [CHANGELOG.md](CHANGELOG.md)。

## 免责声明

- 本项目是**非官方**开源脚本，与安庆师范大学及教务系统开发商无关，不代表任何官方立场。
- 脚本会按预设模板自动填写并提交评教（包含固定评语与固定档位），提交后通常无法修改。请在使用前了解并遵守学校关于评教的相关规定，因使用本脚本产生的一切后果由使用者自行承担。
- 请勿将本脚本用于伪造、刷量或干扰正常教学评价秩序；建议在了解规则的前提下合理使用。

## 许可证

[MIT](LICENSE) © 2026 MashiroKanon15684
