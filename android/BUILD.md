# Android 本地测试包构建

使用 PowerShell 7、Windows x64、Node.js 24.13 或更新版本和 JDK 17。本地脚本使用开源构建工具，不需要 Android Studio 账号、在线构建服务或设备连接。只编译测试 APK。预编译包可以直接用于虚构数据测试，无需自行构建。

## 本地备份

0.6.0 新增 `BackupFiles.java`，沿用 0.5.0 的应用权限清单。安卓通过系统文件选择器创建或打开用户指定的单个文件。每日备份使用用户选择的本地专用文件夹，申请该目录的持久读写授权。停用时释放目录授权。不申请全盘文件访问，不注册后台任务。恢复密钥为 `.key`，本地加密副本为 `.billbak`。

构建后执行 `npm.cmd run test:backup:android` 和 `npm.cmd run test:backup:browser`。前者用 JVM 模拟 Android 文档提供程序，后者在隔离浏览器中读取签名 APK 的网页。实际手机仍需核对系统选择器、关机重启后授权、目录可写性和可用空间，见[恢复说明](../RECOVERY.md)。

## 构建依赖

工具目录默认为 `.local/android-build/`，也可通过 `MYBILL_TEST_SDK` 指定已有的完整本地工具目录。JDK 17 可由环境变量 `MYBILL_JAVA_HOME` 指向，或放在 `.local/android-build/java/<JDK 目录>`。首次开发环境用微软便携 JDK 17。以下工具由公开 Maven 仓库提供，放到项目的 `.local/android-build/`，按左列命名。脚本在运行前核对各文件的 SHA-256。应用不会把这些构建工具装入手机。

| 文件 | 来源 |
| --- | --- |
| aapt2.jar | [AAPT2 8.7.3 Windows](https://dl.google.com/dl/android/maven2/com/android/tools/build/aapt2/8.7.3-12006047/aapt2-8.7.3-12006047-windows.jar) |
| apksig.jar | [apksig 8.7.3](https://dl.google.com/dl/android/maven2/com/android/tools/build/apksig/8.7.3/apksig-8.7.3.jar) |
| r8.jar | [R8/D8 8.7.18](https://dl.google.com/dl/android/maven2/com/android/tools/r8/8.7.18/r8-8.7.18.jar) |
| android.jar | [Robolectric Android 14 平台类及资源](https://repo.maven.apache.org/maven2/org/robolectric/android-all/14-robolectric-10818077/android-all-14-robolectric-10818077.jar) |

```powershell
npm.cmd ci
npm.cmd run build
npm.cmd run android
npm.cmd run test:android
npm.cmd run test:sync:java
npm.cmd run test:qr -- --java
npm.cmd run test:direct:android
npm.cmd run test:direct:java
```

已有同名包时，为了保留旧包可通过 `pwsh -NoProfile -File scripts/build-android.ps1 -Destination .local/next-test.apk` 生成另一份，再用 `node tests/android.ts .local/next-test.apk` 检查。Java 端到端测试读取 `.local/android-build/latest` 指向的最近一次已验证构建目录。

## 实现边界

- Java Activity 只展示打包在 assets 下的页面。固定的本地页面地址为 `https://mybill.invalid/`，所有资源由 WebViewClient 截取并在包内解析，拒绝外部加载。参考 [Android 本地内容加载指南](https://developer.android.com/develop/ui/views/layout/webapps/load-local-content)。
- 手机通信通过 `LanClient.java`。只接受字面量的私有 IPv4 地址、固定端口 45843 和两个协议路径，拒绝重定向。清单中的明文 HTTP 许可供此局域网传输使用，账本内容在应用层加密。没有云端解析、子网扫描、麦克风、通讯录、存储或定位权限。
- 0.6.0 保留 `INTERNET` 和 `CAMERA`。摄像头为可选硬件。用户在 MyBill 中点“扫码配对”后，内置页面才请求视频流。仅接受本地页面来源和单项 `PermissionRequest.RESOURCE_VIDEO_CAPTURE`，未授权时再请求系统相机权限。参考 [Android 运行时权限](https://developer.android.com/training/permissions/requesting) 和 [WebView 资源请求](https://developer.android.com/reference/android/webkit/PermissionRequest)。
- 自动直连增加 `ACCESS_NETWORK_STATE`、`CHANGE_NETWORK_STATE`、`ACCESS_WIFI_STATE` 和标记 `neverForLocation` 的 `NEARBY_WIFI_DEVICES`。仅在 Android 13 及以上由用户发起自动直连时申请附近 Wi-Fi 设备授权。旧系统或用户拒绝后可以从系统 WLAN 手动连接。无定位和蓝牙权限。构建时按实际 APK 权限清单核对。
- `DirectWifi.java` 通过 [Network Request API](https://developer.android.com/develop/connectivity/wifi/wifi-bootstrap) 请求指定名称和口令的本地 Wi-Fi。通过 [系统双连接能力](https://developer.android.com/reference/android/net/wifi/WifiManager#isStaConcurrencyForLocalOnlyConnectionsSupported()) 提示可能的网络切换。具体行为依赖系统和厂商。同步只使用相应 `Network` 的连接对象，不改变全局默认网络。连接申请 60 秒内未完成会释放，核对阶段限 5 分钟。丢失连接、切到后台、取消或完成同步都会结束已建立的自动请求。
- `tests/direct-android.ts` 和 `tests/DirectProbe.java` 只在 JVM 内为本轮构建的原生类提供模拟系统回调，未在设备上运行。测试用系统类和 Windows 模拟程序均不随运行包交付。
- 扫码识别使用随包分发的 jsQR 1.4.0，电脑使用 qrcode-generator 2.0.4 生成二维码。解码在设备上进行。识别、取消、离开页面或 90 秒超时会停止相机。拒绝授权可手动配对。
- 打包时将已签名 APK 及对应的 `.sha256` 文件放在项目 `release` 目录。使用与网页、启动器相同的版本号。先执行 `npm.cmd run windows` 和上述 APK 构建，再执行 `npm.cmd run package:windows`。请勿将自行重新签名的 APK 作为原测试包的升级包分发。
- 构建过程在 `.local/android-build/local-test-signing/` 自动创建本项目独立的测试签名材料。它与账本配对信息和恢复密钥互不相干。请妥善保留以便测试包原地升级，禁止放入发布包或源码包。另一台机器重新构建会有不同签名，无法直接覆盖原签名安装。不要通过卸载来处理升级问题，卸载会清除本机账本。
- `tests/TransportProbe.java` 仅用于测试 JVM，固定发往回环地址。APK 不包含它。真实 WebView 行为和真实局域网连接需要另行实测。
