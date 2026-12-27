---
name: "MyBill"
description: "本人专用的桌面与手机记账界面"
colors:
  ink: "#1d1d1f"
  secondary: "#43454a"
  muted: "#65676f"
  paper: "#ffffff"
  back: "#ffffff"
  line: "#e8e8ed"
  edge: "#d5d6dc"
  axis: "#b8bbc1"
  brand: "#146653"
  green: "#17735f"
  dark: "#0d5042"
  light: "#e9f3ef"
  soft: "#f5f5f7"
  rail: "#f6f6f8"
  selected: "#e8e8ec"
  orange: "#8c500f"
  warm: "#fff6e7"
  red: "#b02e27"
  filter-hover: "#daebe4"
  pending-dot: "#b16817"
  selection: "#d2ece4"
  danger-hover: "#942c26"
  error: "#fff1ef"
typography:
  headline:
    fontFamily: "-apple-system,BlinkMacSystemFont,\"SF Pro Text\",\"Segoe UI Variable Text\",\"Segoe UI\",\"PingFang SC\",\"Microsoft YaHei UI\",system-ui,sans-serif"
    fontSize: "28px"
    fontWeight: 600
    lineHeight: 1.4
    letterSpacing: "-.025em"
  title:
    fontFamily: "-apple-system,BlinkMacSystemFont,\"SF Pro Text\",\"Segoe UI Variable Text\",\"Segoe UI\",\"PingFang SC\",\"Microsoft YaHei UI\",system-ui,sans-serif"
    fontSize: "19px"
    fontWeight: 600
    lineHeight: 1.4
    letterSpacing: "-.012em"
  body:
    fontFamily: "-apple-system,BlinkMacSystemFont,\"SF Pro Text\",\"Segoe UI Variable Text\",\"Segoe UI\",\"PingFang SC\",\"Microsoft YaHei UI\",system-ui,sans-serif"
    fontSize: "15px"
    fontWeight: 400
    lineHeight: 1.5
  hint:
    fontFamily: "-apple-system,BlinkMacSystemFont,\"SF Pro Text\",\"Segoe UI Variable Text\",\"Segoe UI\",\"PingFang SC\",\"Microsoft YaHei UI\",system-ui,sans-serif"
    fontSize: "13px"
    fontWeight: 400
    lineHeight: 1.6
  label:
    fontFamily: "-apple-system,BlinkMacSystemFont,\"SF Pro Text\",\"Segoe UI Variable Text\",\"Segoe UI\",\"PingFang SC\",\"Microsoft YaHei UI\",system-ui,sans-serif"
    fontSize: "12px"
    fontWeight: 500
    lineHeight: 1.5
  action:
    fontFamily: "-apple-system,BlinkMacSystemFont,\"SF Pro Text\",\"Segoe UI Variable Text\",\"Segoe UI\",\"PingFang SC\",\"Microsoft YaHei UI\",system-ui,sans-serif"
    fontSize: "14px"
    fontWeight: 500
    lineHeight: 1.4
  line-amount:
    fontFamily: "-apple-system,BlinkMacSystemFont,\"SF Pro Text\",\"Segoe UI Variable Text\",\"Segoe UI\",\"PingFang SC\",\"Microsoft YaHei UI\",system-ui,sans-serif"
    fontSize: "16px"
    fontWeight: 550
    lineHeight: 1.4
    letterSpacing: "-.01em"
  balance:
    fontFamily: "-apple-system,BlinkMacSystemFont,\"SF Pro Text\",\"Segoe UI Variable Text\",\"Segoe UI\",\"PingFang SC\",\"Microsoft YaHei UI\",system-ui,sans-serif"
    fontSize: "52px"
    fontWeight: 600
    lineHeight: 1.15
    letterSpacing: "-.038em"
  amount:
    fontFamily: "-apple-system,BlinkMacSystemFont,\"SF Pro Text\",\"Segoe UI Variable Text\",\"Segoe UI\",\"PingFang SC\",\"Microsoft YaHei UI\",system-ui,sans-serif"
    fontSize: "38px"
    fontWeight: 600
    lineHeight: 1.45
    letterSpacing: "-.015em"
  detail:
    fontFamily: "-apple-system,BlinkMacSystemFont,\"SF Pro Text\",\"Segoe UI Variable Text\",\"Segoe UI\",\"PingFang SC\",\"Microsoft YaHei UI\",system-ui,sans-serif"
    fontSize: "30px"
    fontWeight: 550
    lineHeight: 1.5
rounded:
  bar: "3px"
  group: "11px"
  tag: "6px"
  choice: "9px"
  control: "10px"
  navigation: "10px"
  segment: "8px"
  sheet: "18px"
  panel: "16px"
  action: "22px"
  round: "50%"
spacing:
  tight: "4px"
  icon: "6px"
  filter: "8px"
  compact: "10px"
  row: "12px"
  column: "14px"
  panel-small: "16px"
  section: "18px"
  stack: "20px"
  panel-block: "22px"
  panel-inline: "24px"
components:
  button-primary:
    typography: "{typography.action}"
    rounded: "{rounded.control}"
    padding: "0 16px"
    backgroundColor: "{colors.brand}"
    textColor: "{colors.paper}"
  button-primary-hover:
    backgroundColor: "{colors.dark}"
  button-default:
    typography: "{typography.action}"
    rounded: "{rounded.control}"
    padding: "0 16px"
    backgroundColor: "{colors.soft}"
    textColor: "{colors.ink}"
  button-default-hover:
    backgroundColor: "{colors.selected}"
    textColor: "{colors.ink}"
  button-danger:
    typography: "{typography.action}"
    rounded: "{rounded.control}"
    padding: "0 16px"
    backgroundColor: "{colors.red}"
    textColor: "{colors.paper}"
  button-text:
    textColor: "{colors.brand}"
    rounded: "{rounded.control}"
  button-icon:
    textColor: "{colors.muted}"
    rounded: "{rounded.control}"
    width: "38px"
    height: "38px"
  field:
    backgroundColor: "{colors.soft}"
    textColor: "{colors.ink}"
    rounded: "{rounded.control}"
    padding: "9px 12px"
  nav-item:
    rounded: "{rounded.navigation}"
    padding: "12px"
  nav-item-current:
    backgroundColor: "{colors.selected}"
    textColor: "{colors.ink}"
  nav-add-icon:
    backgroundColor: "{colors.brand}"
    textColor: "{colors.paper}"
    rounded: "{rounded.round}"
    size: "42px"
  status:
    backgroundColor: "{colors.light}"
    textColor: "{colors.brand}"
    typography: "{typography.label}"
    rounded: "{rounded.tag}"
    padding: "4px 8px"
  status-pending:
    backgroundColor: "{colors.warm}"
    textColor: "{colors.orange}"
  panel:
    backgroundColor: "{colors.back}"
    padding: "0"
  segment:
    rounded: "{rounded.segment}"
    padding: "6px 14px"
  segment-active:
    backgroundColor: "{colors.paper}"
    textColor: "{colors.ink}"
  ledger-row:
    textColor: "{colors.ink}"
    padding: "12px 8px"
  dialog:
    backgroundColor: "{colors.paper}"
    rounded: "{rounded.panel}"
    textColor: "{colors.ink}"
---

# MyBill 设计规范

## Overview

**MyBill · 一眼看清本月收支**

打开账本，先看结余、收入和支出。点任一数字都能查到对应的记录。记一笔在电脑右上角和手机底栏中央，随时可用。

白底、系统字体与清晰的数字构成主要层次。图表直接展示数据，空白区域留给阅读。

- 先看金额和条目，分类图标保持中性。
- 以留白、标题和细分隔线组织内容，常驻界面保持平面。
- 松绿标记主要操作、选中项和数据。待处理或离线用文字说明。

## Colors

正文和数字为近黑色，次要信息为中性灰。页面和弹层是白底，导航和输入区域用浅灰底。松绿作为单一强调色。收入和退款用正号与绿色，日常支出保持正文颜色。删除和风险提示使用红色。

“待同步”说明记录仍在队列中，“待本人确认”说明操作需要审批。两者都用琥珀色，并保留具体文字。 日常已同步状态在桌面以灰色图标和文字显示，手机显示同步图标并保留可访问名称。

## Typography

默认使用各平台的系统无衬线字体与等宽数字。桌面页标题 28px，分区标题 19px，正文 15px，辅助信息 13px。窄屏优先保留主金额，缩小次要标签。

逐笔支出用负号，收入与退款用正号。退款另列“退款”。不计收支的调拨省略符号。 结余根据列宽与数字长度缩放，常规桌面宽度约为 52px。保留完整符号、千分位与两位小数。图轴允许用万、亿缩写，选中数据点时显示精确值。

下列区间依据实际列宽和金额长度变化。缩放用于保留分位和对齐，标题和正文仍按上方的常规字级显示。

| 位置 | 常用范围 |
| --- | --- |
| 结余 | 桌面 40–58px，手机 36–48px。长金额时桌面 27–48px、手机 25–39px，超长合计依列宽计算 |
| 收入、支出 | 桌面 21–31px，手机 18–23px，超长时可降至 16px 并纵排 |
| 分析汇总 | 桌面 22–29px，手机 14–19px，长合计另起一行 |
| 页面标题与名称 | 紧凑布局 20–26px，名称 18–23px，分区 17–19px |
| 弹层 | 标题 18px，金额输入 26–38px，详情金额可缩至 23–28px |
| 辅助提示 | 常规文字 12–13px，极窄页首同步文字最小 11px，同一状态另有提示条 |

## Layout

桌面内容宽度最大 1260px。左栏显示图标和 MyBill，页首同排放置标题、日期、隐藏金额、同步和新增操作。结余与最近收支的左边缘对齐，收入与趋势的左边缘对齐。下面左列最多 7 笔，右列为趋势和构成。分析页保持相同列宽关系。

900px 及以下启用底栏。页首保留 MyBill、测试账本名称、金额开关、同步与待确认入口。宽度低于 760px 时，最近收支排在图表上方。低于 714px 时用当前月份的结余标签直接作为概览标题。在 560px 及以下，弹窗从底部展开，长内容滚动，操作区留出设备安全区。

列表按所在列的实际宽度折叠。低于 700px 时合并分类、账户与项目信息，低于 550px 时日期归组或移入项目副行。长项目可在列表中截短，详情里保留全文。长金额和分类变化可逐项纵排。

## Elevation & Depth

标题、留白和细线区分不同区域。保留弹层的阴影与分段选择处的轻投影。 账目行共享白色背景。分析区横条使用同一列宽和刻度，趋势线只在选中或只有一个数据点时标记圆点。

## Shapes

输入框与导航行圆角 10px，桌面弹窗 16px，手机底部弹层上角 18px。分类图标使用单色线条。手机底栏中间是 42px 的圆形加号，点击区域覆盖整格。窄屏主要操作和日期箭头至少 44px 高。

## Components

### 记账与核对

电脑可用 Alt + N。输入、中文组合输入或弹窗内不触发全局快捷键。回车保存，Esc 关闭。保存并继续只沿用类型、日期和账户，焦点回到金额。焦点用 2px 轮廓标记。模拟 Agent 的修改和删除保持本人确认步骤。

### 筛选与下钻

条件按维度排列。筛选页用同组的浅灰背景、白色选中区和勾选状态，提交前显示笔数。激活条件可逐一清除。图表下钻保留筛选、层级、选中点和返回位置。二级分类标题同行显示所属分类和合计。

### 图表与隐私

分类横条和金额可一起点击。正负金额分居零线两侧，有负值时省略占比。触屏可先选点并逐日微调，键盘可用方向键与回车。隐藏金额时同步移除曲线、数据点、条长、百分比和提示。私人备注默认隐藏。

### 动效

颜色切换 120ms，弹窗入场 160ms。系统减少动态效果时关闭过渡和动画。图表与金额保持稳定。

### 名称和图标

统一写作 **MyBill**。保留已安装应用的入口和浏览器离线存储标识。图标来自本项目绘制的 [M 字矢量标志](public/icon.svg)，由 [本地脚本](scripts/icons.ts) 渲染出 192、512 和 180 像素安装图标。180 像素版本使用满底，便于系统裁切。页面不依赖远程图片或字体。

## Do's and Don'ts

- 让主金额清楚、操作可达、数据来源可追溯。
- 保留范围、筛选、同步与审批状态的清晰文字。
- 避免重复卡片、插画横幅、渐变底和靠多种颜色记忆分类。
- 避免用红色标记普通支出，或在金额隐藏后保留数值线索。

[本机界面验收](UI-CHANGELOG.md) · [双端对照](docs/ui-0.3/index.html)
