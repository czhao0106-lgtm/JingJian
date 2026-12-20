# 第三方组件

镜笺自己的代码使用 [MIT 许可](LICENSE)。下列组件保留各自的许可和声明。

| 组件 | 用途与分发方式 | 声明 |
| --- | --- | --- |
| Microsoft.Web.WebView2 1.0.3967.48 | Windows 编辑窗口。源码包含 `vendor/WebView2` 中的 .NET Framework Core 和 x64 Loader。主程序嵌入这两个 SDK 文件。 | [协议](licenses/WebView2-LICENSE.txt) · [通知](licenses/WebView2-NOTICE.txt) |
| @tabler/icons 3.34.1 | `src/ui/icons.js` 中的工具栏图标子集，嵌入桌面程序。 | [MIT 许可](licenses/Tabler-LICENSE.txt) |
| Zig 0.13.0 交叉编译工具链 | 仅适用于使用 Zig 编译的 Windows x64 像素引擎。包含可能使用的 Zig、MinGW-w64、LLVM libc++、libc++abi 和 libunwind 声明。Windows 默认构建使用 MSVC。 | [编译工具链声明](licenses/Cross-Toolchain-NOTICE.txt) |

安装与便携包均不分发 WebView2 Runtime、FFmpeg、ffprobe、Visual Studio、Zig、Node.js、Python 和测试工具。FFmpeg 作为本机独立程序运行。重新分发其他组件前请单独核对其许可。
