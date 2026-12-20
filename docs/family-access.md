# 网页管理「外网家庭访问码」

这是可选的 Sakura FRP 家庭 HTTPS 网关功能，与设置里原有的「访问密码」分开。连接家庭 Wi-Fi 后，直接用药箱的内网地址打开设置。已升级网关的设备才显示「外网家庭访问码」；必须输入当前访问码，保存后旧的外网二维码和登录会话立即失效。网关不返回任何访问码，不把它写入药品数据库、备份或 Git。正在处理的旧请求可能完成。

## 升级已运行的玩客云网关（ARMv7）

1. 在最新版源码运行 `npm run build:arm`，更新主应用按原部署流程进行。同一次构建额外输出 `release/cabinet-gate`，不打包进药箱主应用。
2. **仅已有家庭外网网关的系统**：将新 `cabinet-gate` 可执行文件和 `ops/bear-cabinet-gate.service` 上传到玩客云临时目录。先保留原网关二进制和 unit 作为回退副本；不要覆盖 `/etc/bear-cabinet/remote.env`、药品数据或 FRP 配置。
3. 在玩客云创建专用系统组：`getent group bear-cabinet-admin >/dev/null || sudo groupadd --system bear-cabinet-admin`。通过 `sudo systemctl edit bear-cabinet` 为主服务加一个 drop-in（普通药箱安装不需要）：

   ```ini
   [Service]
   SupplementaryGroups=bear-cabinet-admin
   ```

4. 从上传目录运行以下命令。先写新文件再替换，避免直接覆盖正在运行的二进制文件。

   ```sh
   sudo install -m 0755 cabinet-gate /opt/bear-cabinet/cabinet-gate.next
   sudo mv -T /opt/bear-cabinet/cabinet-gate.next /opt/bear-cabinet/cabinet-gate
   sudo install -m 0644 bear-cabinet-gate.service /etc/systemd/system/bear-cabinet-gate.service
   sudo systemctl daemon-reload
   sudo systemctl restart bear-cabinet bear-cabinet-gate
   systemctl is-active bear-cabinet bear-cabinet-gate
   ```

5. 在家庭 Wi-Fi 打开内网药箱，确认新设置可见后，再用**原访问码**确认外网登录仍可用。软件升级本身不会换码。管理接口通过本机 Unix 套接字连接，公网网关不会转发该接口。只需回退时，使用原二进制和原 unit；**如果升级后已经换码，旧网关只会读 `remote.env` 的引导码，回退前应在玩客云私下同步最新访问码，避免旧码恢复有效**。

## 换码与二维码

首次安装仍从 `/etc/bear-cabinet/remote.env` 的 `BEAR_ACCESS_CODE` 读取原访问码。通过网页成功换码后，新码保存在网关专属的 systemd 状态目录（`/var/lib/bear-cabinet-gate`）并优先使用；不要再只修改引导值。请私下保管新码，不上传 Git。

若已有私人的扫码卡，更新 Windows 项目 `.local/remote.json` 的 `key`，保持 `url` 不变，运行 `node ops/private-access.mjs` 重新生成 `.local/外网药箱入口.html`。旧卡不会自动更新，也不用把新码发到聊天里。
