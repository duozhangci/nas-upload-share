# NAS Upload Share

NAS 文件上传分享系统 - 支持拖拽上传、文件夹管理、外部分享链接，适用于 Synology NAS 等设备。

## 功能特性

- 📤 **拖拽上传** - 多文件同时上传
- 🗂️ **文件夹管理** - 创建、删除、导航
- 🔗 **外部分享** - 生成免登录外部访问链接
- 📱 **响应式** - 支持桌面和手机自适应
- 🔐 **HTTP Basic Auth** - 内置认证保护
- 🚀 **一键部署** - 支持 Docker 和直接运行

## 快速开始

### 环境要求

- Node.js >= 16.0.0

### 安装

```bash
git clone <repository>
cd nas-upload-share
npm install
```

### 运行

```bash
# 默认配置（密码: admin123，端口: 3000）
npm start

# 自定义配置
PASSWORD=yourpassword PORT=8080 BASE_DIR=/path/to/uploads npm start
```

### Docker 部署

```bash
docker build -t nas-upload-share .
docker run -d -p 3000:3000 \
  -e PASSWORD=yourpassword \
  -v /your/uploads:/app/uploads \
  nas-upload-share
```

## 配置说明

| 环境变量 | 说明 | 默认值 |
|---------|------|--------|
| `PORT` | 服务端口 | `3000` |
| `PASSWORD` | 访问密码 | `admin123` |
| `BASE_DIR` | 上传根目录 | `./uploads` |
| `NODE_ENV` | 开发/生产模式 | `production` |

## 认证方式

服务使用 HTTP Basic Auth，用户名: `admin`，密码: 环境变量 `PASSWORD`

分享链接无需认证可直接访问

## 飞书网页应用部署

本系统支持部署为飞书（Feishu）网页应用，可通过飞书工作台直接访问。

### 部署方式

1. **通过反向代理暴露公网**（如 nginx、Synology DSM 等）
2. **飞书小程序配置**:
   - 在飞书开放平台创建应用
   - 配置「网页」类型应用
   - 填入公网访问地址（如 `https://your-domain.com/upload/`）
3. **注意**: 服务使用 HTTP Basic Auth，飞书验证URL时需绕过认证，建议将 `/upload/share/` 等分享端点排除认证

### 飞书兼容配置示例（nginx）

```nginx
location /upload/ {
    # 飞书验证路径放行
    location ~ ^/upload/ping$ {
        proxy_pass http://127.0.0.1:3000;
        auth_basic off;
    }
    # 其他路径需要 Basic Auth
    auth_basic "NAS Upload";
    auth_basic_user_file /etc/nginx/.htpasswd;
    proxy_pass http://127.0.0.1:3000;
}
```

## 项目结构

```
nas-upload-share/
├── server.js          # Express 服务端
├── package.json       # npm 配置
├── README.md         # 本文件
├── uploads/          # 上传文件目录（需创建）
└── public/           # 静态资源（可选）
```

## API 路由

| 路由 | 说明 | 认证 |
|------|------|------|
| `GET /` | 主面上传页 | 需要 |
| `GET /entry/` | 快捷入口页 | 需要 |
| `POST /` | 上传/创建文件夹/删除 | 需要 |
| `GET /download` | 文件下载 | 需要 |
| `GET /share/dir/:token` | 目录分享页 | 无需 |
| `GET /share/file/:token` | 文件分享页 | 无需 |

## License

MIT
