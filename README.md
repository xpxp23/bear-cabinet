# 小熊药箱 · Bear Cabinet

一款为家庭 Wi-Fi 设计的自托管药品库存工具。手机浏览器直接使用，默认展示儿童分类，支持自然语言记药、多人共享、合照识别、批次有效期和补货清单。

> 仅用于库存管理。儿童、成人或共用是家庭自定义分类，不能用于判断用药安全。合照识别结果需要核对。

<img src="docs/demo-mobile.png" width="310" alt="手机端示例药箱，含儿童、成人和全部筛选">

上图为内置示例数据，可从「药箱设置 → 查看示例药箱」进入体验。退出示例后回到实际库存。

## 在本机试用

需要 Node.js 22、npm、Go 1.27.5 或更高版本。仓库包含本地 OCR 模型，普通录入和库存管理无需模型密钥。

```shell
npm ci
npm run build
go run ./server
```

打开 [本机药箱](http://127.0.0.1:8088/)。默认只在回环地址上监听，数据保存在 `.local/data`。前端开发时保持 Go 服务运行，在另一终端执行 `npm run dev`。

## 家人怎么用

- 首页默认儿童，点「成人」「全部」切换。共用药品会出现在两个分类里，库存只记录一次。分类由家人维护，不用于判断适用人群。
- 点「添加药品」，只写药名就能保存。数量默认「有」，不计为 1，也不触发低库存提醒。点卡片上的「有」或数量可以随时清点。多批次保留各自的库存和效期，只要有未清点批次，合计就显示「有」。
- 在「智能记药」输入，或用手机键盘语音听写。「蒙脱石散还剩三袋」「美林用完了」「新买了两盒蒙脱石散，每盒十袋」。单条明确的余量变化可直接保存，其他情况核对后保存。改错可在操作记录里撤销。
- 点「合照批量入库」，把药盒正面一起拍清楚，补充一句说明即可。不必每盒单独拍。先核对盒数、规格、单位、分类及有效期。文字不清、遮挡、相同包装的不同角度都可能造成漏记或重复。
- 右上角「设置 → 云端视觉与文字识别」选择「OpenAI 兼容」、阿里云百炼（北京）或 OpenAI，填入已开通的视觉模型名和密钥，保存。密钥由你自己填写。默认的本地识别在手机浏览器运行，第一次从玩客云加载约 26 MB。手机连接普通 HTTP 时，请用输入法语音键。
- 自动参考图只按药名向 [39 药品通](https://ypk.39.net/) 查询，品牌信息在本地比对。不保证同规格或同版包装。点详情图片可替换，在设置里可关闭。照片识别的合照不会自动作为单品图。
- 「补货清单」可以复制到备忘录。提醒在界面内显示。每日快照保留 14 天，均在玩客云本机。建议定期从「设置 → 数据与备份」下载 ZIP 保存到另一台设备。Excel 分库存、批次两个工作表。

## 使用 OpenAI 兼容接口

1. 在「药箱设置 → 云端视觉与文字识别」选择「OpenAI 兼容」。也可以在「合照批量入库」中点「配置云端视觉」，保存后会回到原来的合照。
2. 填服务商给的 Base URL、模型名和 API 密钥。例如 `https://api.example.com/v1` 是格式示例，需换成真实地址。也支持完整的 `/chat/completions` 地址。只填域名根地址时默认追加 `/v1/chat/completions`。有自定义路径时在路径后追加 `/chat/completions`。公网须用 HTTPS，局域网模型可填同一家庭子网内另一台设备的 HTTP 数字 IP 和端口。地址中不要填密钥或查询参数。更换服务或地址需重填密钥。
3. 接口使用 Bearer 认证、Chat Completions 非流式请求。纯文字发送字符串。合照使用 `image_url` 传 JPEG 的 Base64 数据，模型需支持图片并按提示返回 JSON。仅支持 Responses API 的接口无法使用。兼容模式不会强制附加 `response_format` 或 `enable_thinking`。
4. 可先点「测试图片识别」，发送一张程序生成的色块图及测试说明，可能产生一次调用费用。此操作不会读取库存或相册，也不会保存设置。看到计数正确再点「保存设置」。普通首页输入默认本地解析，需要云端时点「用 AI 解析」。切回「仅本地识别」并保存会删除当前服务配置，历史数据库快照按原保留期轮换。

## 网络和数据

应用没有登录密码。家庭网段内的设备可以读写库存、导出数据、修改设置或使用已配置的模型。使用可信 Wi-Fi，避免将服务端口映射到公网。HTTP 连接未加密。

- 选择云端识别时，本次文字和照片发给所选模型服务，可能产生费用。普通输入默认本地解析。
- 启用包装参考图时，服务会按药名向 39 药品通发起查询。可在设置中关闭。
- 模型密钥保存在服务端数据库及数据库快照中。网页不回显密钥，便携 ZIP 不导出密钥。请把整个数据目录及备份视为私人信息。
- 仓库只包含程序和演示资源。请通过 Git 提交源码，避免直接拖入整个本地工作目录。

## 部署到 ARMv7 设备

以下流程适用于运行 Linux、systemd 和 Python 3 的 ARMv7 设备。部署端需具备 Python 3.11、Paramiko 和经验证的 SSH 主机指纹。部署脚本使用 sudo 安装系统服务。示例地址和 SSH 用户名请替换为自己的值。

```shell
npm ci
npm run build:arm
python -m pip install paramiko
python ops/deploy.py --host 10.23.7.42 --user your_user --prefix 24
```

- 构建产物为 `release/bear-armv7.tar.gz`。部署工具先在临时目录执行独立测试，再更新服务程序，保留原有库存。SSH 密码在终端交互输入。
- 默认监听指定私网地址的 8786 端口。请在路由器上固定设备地址，并根据家庭网络调整网段前缀。
- systemd 服务名为 `bear-cabinet`。程序位于 `/opt/bear-cabinet/current`，数据位于 `/var/lib/bear-cabinet`，服务密钥配置位于 `/etc/bear-cabinet/secrets.env`。用 `systemctl status bear-cabinet` 查看状态。
- 从 ZIP 恢复到全新目录可执行 `python ops/restore.py 文件.zip 新目录`。验证记录及照片后再停服切换，保留旧数据和目录权限。恢复后重新配置模型密钥。不要同时启动两个进程写同一数据库。

## Agent 与 MCP

项目级 `.codex/config.toml` 通过 Python 标准库启动 stdio MCP 服务。部署工具生成的 `.local/agent.json` 包含独立访问令牌，需要私下保存。请在受信任的本地项目中启用连接。`python agent/cabinet.py tools` 会列出支持的操作。数量 `null` 表示「有」，`0` 表示用完。

## 验证

```shell
go test ./...
go vet ./...
node --import tsx --test tests/domain.test.ts
npm run build
```

浏览器测试需要 Chrome 和独立的本机测试程序。Windows 下先执行 `go build -o release/test-cabinet.exe ./server`，Linux 下输出为 `release/test-cabinet`，再执行 `npm run test:e2e`。已配置 Agent 时，可以用 `python tests/agent_smoke.py --live-read` 做只读连接检查。

## 资源说明

中文 OCR 模型来自 [RapidOCR](https://github.com/RapidAI/RapidOCR) 的 rapidocr-onnxruntime 1.4.4 和 [PaddleOCR](https://github.com/PaddlePaddle/PaddleOCR) 的 PP-OCRv4，由 ONNX Runtime Web 在浏览器中运行。[模型来源及第三方许可](docs/第三方资源.md) · [插画提示词和位置](docs/美术资源.md)

### 家庭外网网关（可选）

已有 Sakura FRP 家庭 HTTPS 网关的设备，可以按[网关升级说明](docs/family-access.md)启用局域网网页改码。它与内置「访问密码」是两个入口，不需要重新配置 FRP 隧道。
