# dsh-remote-gateway

**中文** | [English](docs/README_EN.md)

为 DeepSeek Harness 提供安全的反向代理。

DSH 本身**始终只监听**`127.0.0.1`，由网关提供转发向局域网开放。

## 工作方式

```text
浏览器
  → dsh-remote-gateway（白名单 + 密码认证）
  → http://127.0.0.1:<DSH Web 端口>
```

## 要求

- DSH `0.1.1-rc.2` 或更新的兼容版本
- Node.js `^22.23.2 || ^24.19.0`（须使用仍受支持分支的最新安全补丁版本）
- pnpm

## 安装

Github安装：
```sh
dsh plugin --profile web add github:RyensX/dsh-remote-gateway
```

源码安装：

```sh
pnpm install
pnpm build
dsh plugin --profile web add .
```

卸载：

```sh
dsh plugin --profile web remove dsh-remote-gateway
```

## 网关配置

设置页提供：

- 远程网关开关，默认关闭，关闭和重新开启均实时生效；
- 当前实际访问地址、网卡名称和对应二维码；
- 监听地址，默认 `127.0.0.1`；需要局域网访问时再显式改为 `0.0.0.0` 或指定的网卡地址；
- 端口；
- IP 白名单；
- 额外允许的 DNS 名称或 NAT 访问 IP（精确 Host 白名单）；
- 认证滑动过期时间，默认 180 分钟；
- 密码修改；
- 可选 HTTPS 证书和私钥。

所有设置都在点击“保存”后实时生效，无需重启 DSH。监听地址、端口或 HTTPS 发生变化时，网关会自动切换外部监听器；不同端点会优先先启动新监听再关闭旧监听，同一端口切换可能产生极短中断并要求客户端重新认证。新监听启动失败时会保留或恢复原监听器，并在本机设置页显示错误。会话按令牌独立滑动过期，最长绝对生命周期为 7 天；服务端推送和心跳不会续期。首次设置密码前不会启动独立网关监听器。关闭网关会停止局域网监听、断开远程长连接并清除所有远程认证，本机的 `127.0.0.1` DSH 不受影响。

### IP 白名单

只有特定设备使用时建议设置，更安全

白名单一行一项，支持精确 IPv4、IPv6 和 CIDR，例如：

```text
192.168.1.20
192.168.1.0/24
fd00::/8
```

留空表示不限制来源 IP。白名单只是额外准入条件，命中白名单后仍然必须输入密码。来源 IP 只读取 TCP socket，不信任代理请求头。

### 访问域名

网关始终接受本机网卡 IP 和 `localhost`。如需使用证书中的局域网域名、自定义 DNS 名称，或容器/NAT 后的外部访问 IP，必须在“额外允许的 Host”中逐行显式配置，例如 `dsh.home.example`。不在名单内的 Host 会返回 `421`，以阻止 DNS 重绑定；这里只填写精确域名或 IP，不填写协议和端口。

### HTTPS

HTTPS 使用宿主机上的 PEM 文件：

```yaml
dsh-remote-gateway:
  tls:
    enabled: true
    certPath: /absolute/path/to/cert.pem
    keyPath: /absolute/path/to/key.pem
```

证书和私钥路径必须是绝对路径，并且必须指向不超过 1 MiB 的普通文件；设备、管道和目录会被拒绝。保存证书配置后网关会立即加载证书并切换监听器。证书读取或解析失败时不会降级到 HTTP，原监听器会继续提供服务并在本机设置页显示错误。仅覆盖同一路径下的证书文件不会触发自动加载，此类文件内容变更仍需重启 DSH。

HTTP 模式仅适合临时使用的可信局域网。认证页和设置页会显示明文传输警告；密码、会话 Cookie 和 DSH 内容都可能被同一网络中的监听者看到。长期使用或监听非回环地址时应配置 HTTPS，并同时设置 IP 白名单和主机防火墙规则。

## 开发检查

```sh
pnpm typecheck
pnpm lint
pnpm test
pnpm build
pnpm pack --dry-run
```
