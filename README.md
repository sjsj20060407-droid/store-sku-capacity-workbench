# 门店 SKU 容量工作台

本仓库包含两套面向 Theory 门店容量管理的工具：一套旧版多人协作录入工作台，以及一套新版独立计算工作台。请根据用途进入对应项目，避免混淆数据模型和启动方式。

## 选择项目

| 项目 | 用途 | 入口 |
| --- | --- | --- |
| 新版独立计算工作台 v1.7 | 按已确认规则计算 SKU 容量，查看门店与性别区明细、提醒、快照并导出结果 | [`capacity-engine-v1.7/README.md`](capacity-engine-v1.7/README.md) |
| 旧版协作工作台 | 维护门店、分区、家具数量和容量规则；可接入 Supabase 多人协作 | 本页“旧版协作工作台”部分 |

## 新版工作台：快速开始

请先进入 `capacity-engine-v1.7/`。

- **macOS**：解压后双击 `Theory Capacity.app` 或 `start_mac.command`。
- **Windows**：安装 Python 3.9 或更新版本，解压后双击 `start_windows.bat`。
- 首次运行需要联网安装 Python 依赖；服务启动后，浏览器会打开 `http://127.0.0.1:8765`。
- 不要直接打开 `web/index.html`，页面依赖本地服务。

若 Windows 电脑没有 Python 或受公司策略限制，不必在该电脑安装程序：在另一台获准的电脑上启动服务，然后让 Windows 设备连接同一可信局域网并用浏览器访问总览页显示的地址。详见[跨设备访问指南](capacity-engine-v1.7/docs/windows-lan-access.md)。

## 旧版协作工作台

旧版以门店家具录入和规则维护为主。双击仓库根目录的 `启动工作台.command` 可打开本地演示页面；需要多人共享时，按下方步骤配置 Supabase。

### 启用多人协作

1. 在 [Supabase](https://supabase.com/) 创建项目。
2. 在 SQL Editor 运行 `supabase/schema.sql`。
3. 在 Authentication 创建管理员账号，并在 `profiles` 表中将其角色设为 `admin`。
4. 在旧版工作台“协作设置”中填写 Project URL 和 Anon public key。不要填写 `service_role` 密钥。
5. 管理员登录后执行“首次上传”，再为成员分配 `admin`、`editor` 或 `viewer` 角色。

旧版支持按省份、门店、性别和分区录入家具，提供文字/语音批量录入、容量规则维护、汇总导出及断网待同步。其数据与新版计算工作台分开保存。

## 新版工作台的计算口径

- 基线家具来自 `capacity-engine-v1.7/data/source/` 中的 PF 家具清单；数据范围为 61 家门店。
- 计算依据为 v1.8 容量规则；裤装主推模式按照判断树 v1.3 按门店、性别区、季节和分区运行。
- 完全缺少的性别区代表未提供数据，不会按零家具处理。
- 数据版本页支持先预览家具清单差异，再确认导入。
- `dress_focus` 尚待确认，触发时会阻断，不会自动回退为默认规则。

## 局域网与 Agent 安全

- 新版跨设备访问没有登录验证。仅在可信任的内部网络使用，切勿直接暴露到互联网。
- 新版 GLM Agent 使用者配置的 API；消息和按指令读取的工作台数据会发送给配置的模型服务。请遵守公司的数据传输要求。
- SQLite 数据库、Agent API Key、虚拟环境、导出报告和安装包不应提交。子项目 `.gitignore` 已排除这些本机文件。
- 同一局域网访问的是服务端电脑上的同一份数据；将项目复制到其他电脑会形成独立数据环境。

## 文档

- [新版工作台 README](capacity-engine-v1.7/README.md)
- [Windows 无 Python 环境时的访问流程](capacity-engine-v1.7/docs/windows-lan-access.md)
- [v1.8 容量规则说明](capacity-engine-v1.7/web/容量规则_v1.8.md)

## 项目结构

```text
.
├── capacity-engine-v1.7/   # 新版独立计算工作台及其文档
├── data/                   # 旧版协作工作台数据
├── supabase/               # 旧版协作工作台云端表结构
├── 启动工作台.command       # 旧版协作工作台启动入口
└── README.md               # 项目导航与安全说明
```
