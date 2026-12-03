# 栖屿 · NAS 内网门户

在项目目录创建 .env 文件，填写 ADMIN_PASSWORD=你的初始管理员密码（至少 8 位），然后运行以下命令。

```sh
docker compose up -d --build
```

浏览器访问 http://服务器内网IP:16000 。要更换宿主机端口，可在 .env 增加 PORT=8081。初始密码仅在空数据卷首次启动时读取，后续在设置中更改。建议使用受信任的内网 HTTPS 反向代理保护密码与 PIN 的传输。

点击齿轮输入管理员密码，添加服务或组件，指定页码和位置。勾选「加入 Dock」固定常用服务。项目编辑页点「确定」后，在设置主页点「保存」提交更改。首次设置 PIN 后，任意访客都可通过小锁锁住全员桌面。任意一人输入正确 PIN 后即解除全局锁定。页面首次打开和当前设备完成登录、锁定、解锁或保存等操作后检查状态。其他已打开的页面需刷新才能看到变化。

SQLite 数据库位于命名卷 portal-data，包含布局、图片外链及密码摘要。更新时重新运行启动命令。备份前停止容器并复制数据卷。不要使用 docker compose down -v，除非希望清空数据。

本机也可直接设置 ADMIN_PASSWORD 环境变量并运行 python3 server.py。默认使用当前目录下的 data 文件夹。

默认桌面与锁屏使用蓝灰纯色。在「设置 → 壁纸」中可选择颜色并保存。也可以在此填写名称和 HTTP(S) 图片地址，点击「添加并选用」，再保存设置。桌面和锁屏共用所选壁纸。每台设备都需要能访问图片地址，可以使用 NAS 静态文件服务。

服务图标支持直接粘贴外链，也可按名称或域名从 [Dashboard Icons](https://github.com/homarr-labs/dashboard-icons) 匹配 CDN 地址。系统图标由内嵌 SVG 绘制。首次升级时，原本使用上传图片或旧本地路径的配置会备份到同一数据库的 `legacy_image_config` 表。旧本地壁纸回退到默认纯色，海岸图仍可在壁纸库选用，旧服务图标回退到默认显示，可在设置中重新指定。

## 使用预构建镜像

离线部署时，按 NAS 架构复制对应的镜像包。运行 `uname -m` 可查看架构，`x86_64` 对应 amd64，`aarch64` 对应 arm64。导入镜像后，将 compose.image.yaml 和包含 ADMIN_PASSWORD 的 .env 放在同一个目录，再启动服务。

```sh
docker load -i nas-panel-2026.11.24-amd64.tar.gz
docker compose -f compose.image.yaml up -d
```

ARM64 设备请把导入命令中的文件名换成 nas-panel-2026.11.24-arm64.tar.gz。访问 NAS 的内网 IP 和 .env 中的 PORT，默认端口为 16000。镜像包含页面和内置资源，数据库保存在项目旁的 `.data/portal.db`。若要换到另一个 NAS 共享目录，在 .env 中设置 `NAS_PANEL_DATA_DIR=/你的共享目录/nas-panel-data`。目录初始化服务会设置挂载目录的所有者，供以非 root 用户运行的门户写入。自定义路径请使用允许设置目录所有者的 NAS 本地共享目录。

### 从旧镜像部署的数据卷迁移

更新 Compose 文件前，把旧文件复制为 `compose.image.old.yaml`，并在同一项目目录导出数据库。已有备份文件时请换个文件名。

```sh
docker compose -f compose.image.old.yaml exec -T portal python -c 'import sqlite3,sys; db=sqlite3.connect("/data/portal.db"); sys.stdout.buffer.write(db.serialize())' > portal-backup.db
```

用新版 Compose 启动门户前，导入备份。恢复命令会在数据库已存在时退出，避免覆盖已有数据。

```sh
docker compose -f compose.image.yaml run --rm -T portal python -c 'import sqlite3,sys; db=sqlite3.connect(":memory:"); db.deserialize(sys.stdin.buffer.read()); db.execute("SELECT id FROM portal").fetchone(); open("/data/portal.db","xb").write(db.serialize())' < portal-backup.db
docker compose -f compose.image.yaml up -d
```


## 发布到 Docker Hub

在 Docker Hub 创建镜像仓库，再在 GitHub 仓库的 Actions 设置中添加变量 DOCKERHUB_IMAGE（例如你的命名空间/nas-panel）、DOCKERHUB_USERNAME，以及具有推送权限的 DOCKERHUB_TOKEN 密钥。运行 **Publish to Docker Hub** 工作流，填写版本号。同一个版本标签包含 linux/amd64 和 linux/arm64。

也可以在本机登录 Docker Hub 后用 Buildx 发布。替换下面的仓库名和版本。

```sh
docker login
docker buildx build --platform linux/amd64,linux/arm64 \
  -t YOUR_NAMESPACE/nas-panel:2026.11.24 --push .
```

在 NAS 的 .env 设置 NAS_PANEL_IMAGE=你的命名空间/nas-panel:2026.11.24，然后执行以下命令。升级时更换版本号，在同一个 Compose 项目目录再次运行。

```sh
docker compose -f compose.image.yaml pull
docker compose -f compose.image.yaml up -d
```

### NAS 单服务部署

[compose.hub.yaml](compose.hub.yaml) 使用 Docker Hub 的权限修复版镜像，默认将 NAS 的 `/volume3/docker/nas-panel/.data` 挂载到容器。镜像从 `2026.11.24-r1` 起在启动时准备挂载目录和 SQLite 文件的权限，随后以非 root 用户运行。升级已有部署时，只更改镜像标签，保留当前数据库挂载路径。

部署完成后，在同一内网的浏览器打开 `http://NAS内网IP:16000`。若要更改访问端口，可在 Compose 同目录的 `.env` 写入 `PORT=8301`，或在 NAS 的 Compose 编辑器里把端口映射改成 `"8301:8080"`。重新部署后访问 `http://NAS内网IP:8301`。

要修改容器的 HTTP 监听端口，可在 Compose 同目录的 `.env` 增加 `CONTAINER_PORT=8081`。Compose 会同时更新容器的 `PORT` 环境变量和端口映射。NAS 对外端口继续由 `PORT` 决定，默认是 16000。
