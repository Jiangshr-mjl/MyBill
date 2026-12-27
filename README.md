# MyBill

在 Android 手机上随手记账，在 Windows 电脑上查看收支和消费趋势。两端各自保存一份完整账本，电脑关机、手机断网时都能照常使用。无需注册账号或连接云服务。

**[下载 Windows 版](https://github.com/Jiangshr-mjl/MyBill/releases/download/v0.6.0/MyBill-0.6.0-Windows.zip)**　·　**[下载 Android APK](https://github.com/Jiangshr-mjl/MyBill/releases/download/v0.6.0/MyBill-0.6.0-android-test.apk)**　·　[发行说明](https://github.com/Jiangshr-mjl/MyBill/releases/tag/v0.6.0)　·　[SHA-256 校验值](https://github.com/Jiangshr-mjl/MyBill/releases/download/v0.6.0/MyBill-0.6.0-SHA256.txt)

> **0.6.0 预发布版**　目前面向单人、单账本和人民币场景。跨端与恢复流程已用虚构账目演练，部分系统行为仍需真机验证。请先使用虚构数据，保留已有账本及备份。

<p align="center">
  <img src="docs/lan-0.4/desktop-synced.png" width="73%" alt="Windows 收支明细，展示虚构收入、退款与支出">
  <img src="docs/lan-0.4/phone-synced.png" width="22.5%" alt="Android 手机同步后的同一组虚构明细">
</p>

## 能做什么

- **日常记账**　记录收入、支出、退款和不计收支的转账。支持两级分类、多标签、可选账户与默认账户。电脑按 `Alt + N` 快速录入。
- **消费分析**　从日、周、月、年或自定区间下钻到明细。跨月退款可以按实际到账日期统计，也可以回到原消费月份核算。
- **双端同步**　在互通的局域网、手机热点或电脑临时 Wi-Fi 下，由手机发起同步。两端改过同一笔时，先核对再合并。
- **备份与恢复**　保留 30 天修改历史与回收站。可在两端分别启用加密备份、导出独立副本，恢复前预览差异和预计结余。

## 快速开始

| 平台 | 环境 | 安装 |
| --- | --- | --- |
| Windows | Windows 10 / 11、Edge 或 Chrome、.NET Framework 4.8、[Node.js](https://nodejs.org/) 24.13 或更新版 | 将 Windows ZIP 完整解压到固定目录，双击 `MyBill.exe`。保留所有子目录。 |
| Android | Android 9 或以上，较新的 Android System WebView | 直接下载安装 APK，也可以在电脑的「手机安装与配对」中扫码下载。已有同签名版本请覆盖更新，勿卸载或清空数据。 |

**第一次同步**　电脑打开「手机安装与配对」，选择局域网或无线直连。手机在 MyBill 的「我的账本」中选择相同方式，点「扫码配对」并确认。之后每次开启接收或直连后，在手机点同步即可。局域网模式需要两台设备能互相访问。校园网限制设备互访时，可尝试无线直连或手机热点。

**第一次备份**　在「设置 → 备份与恢复」生成并验证恢复密钥，手动选择本地专用目录。应用在前台使用时保存当天的最新副本，保留最近 30 个成功备份日。完全退出后会在下次打开时保存当前状态。

[Windows 使用说明](WINDOWS.md) · [配对与同步排障](LAN-0.4.md) · [备份与换机恢复](RECOVERY.md) · [测试范围和限制](ACCEPTANCE.md)

Windows 压缩包内还提供离线图解。解压后，打开 `docs/qr-0.6.0/index.html` 查看配对步骤，或打开 `docs/backup-0.6.0/index.html` 查看备份和恢复步骤。

## 数据保管

- 电脑账本保存在原浏览器配置下的 `http://127.0.0.1:4174` 站点存储中。Android 账本保存在应用数据中。清除站点数据或卸载应用可能丢失本机记录。
- 配对设备间会传递账目、私人备注、近期历史和删除操作。请只配对自己的设备。未同步的记录只能从对应设备或它的备份中找回。
- 加密备份与设备原账本采用不同的存储方式。原账本没有额外的应用层静态加密。请将 `.key` 密钥和 `.billbak` 副本分开保管，密钥文件没有密码，遗失后无法重置。
- 请勿在 GitHub 的 Issue、评论、截图或提交中放入个人账目、配对码、备份或密钥。

## 从源码运行

使用 Node.js 24.13 或更新版。在 Windows 上可执行以下命令。

```powershell
npm.cmd ci
npm.cmd run build
npm.cmd start
```

本地网页使用 `127.0.0.1:4174`。创建 Windows 启动器需要 PowerShell 7 和 .NET Framework，执行 `npm.cmd run windows`。需要安卓安装包时请先按 [Android 构建说明](https://github.com/Jiangshr-mjl/MyBill/blob/v0.6.0/android/BUILD.md) 配置工具，再执行 `npm.cmd run android`。自行构建的 APK 使用自己的签名，请保管好签名文件。

`npm.cmd run demo` 和 `启动账本.cmd` 对应独立的旧演示环境（4173），含模拟 Agent 审批。当前本地账本与该环境隔离，未接入外部 Agent。

## 验证

| 命令 | 覆盖范围 |
| --- | --- |
| `npm.cmd run check`、`npm.cmd test` | TypeScript、金额、退款、历史、同步协议和恢复规则 |
| `npm.cmd run test:backup` | 加密副本、恢复合并、目录授权、轮换和错误处理 |
| `npm.cmd run test:backup:scale`、`npm.cmd run test:sync:year` | 5 万笔虚构账目的恢复，以及一年的双端同步演练 |
| `npm.cmd run test:backup:browser`、`npm.cmd run test:backup:android` | 电脑及 APK 页面离线互读，安卓文件接口模拟 |
| `npm.cmd run test:backup:sync` | 恢复后与配对设备同步，核对记录和金额 |
| `npm.cmd run test:qr`、`npm.cmd run test:direct:java` | 虚拟相机扫码和模拟无线直连 |
| `npm.cmd run test:proof` | 本地离线图解、资源与窄屏布局 |

浏览器测试使用隔离配置，可以通过 `BILL_BROWSER` 指定 Edge 或 Chrome。需要 APK 或 JVM 的测试请先完成对应的本地构建。
