export type GatewayLocale = 'en' | 'zh'

export type GatewayTextKey = keyof typeof en

type TextParams = Readonly<Record<string, string | number>>

const en = {
  documentTitle: 'DSH Access Authentication',
  loginDescription: 'Enter the access password.',
  setupDescription: 'Before first use, set a password for remote access.',
  setupSuccessDescription: 'The remote access password is set. You can now enter DSH.',
  setupUnavailableDescription: 'The remote gateway does not have a password yet.',
  insecureWarning: 'This connection does not use HTTPS. Only enter your password on a trusted LAN.',
  accessPassword: 'Access password',
  passwordPlaceholder: 'Enter password',
  enter: 'Enter',
  setAccessPassword: 'Set access password',
  minimumPasswordPlaceholder: 'At least 15 characters',
  confirmAccessPassword: 'Confirm access password',
  confirmationPlaceholder: 'Enter the password again',
  passwordHashHint: 'Only a salted password hash is stored; the plaintext password is never saved.',
  finishSetup: 'Finish setup',
  enterDsh: 'Enter DSH',
  localSetupNotice: 'Open the 127.0.0.1 address below on the computer running DSH to finish setup.',
  localSetupTitle: 'Local setup address',
  localSetupHint: 'This address can only be opened on the computer running DSH.',
  localSetupAddress: 'Local setup address',
  incorrectPassword: 'Incorrect password.',
  ipLocked: 'This IP is temporarily locked. Try again in {seconds} seconds.',
  passwordBusy: 'Too many password operations are in progress. Try again in {seconds} seconds.',
  incorrectPasswordLocked: 'Incorrect password. This IP is temporarily locked; try again in {seconds} seconds.',
  errorPasswordAlreadyConfigured: 'The gateway password is already configured.',
  errorPasswordMismatch: 'The passwords do not match.',
  errorAuthenticationRequired: 'Authentication is required.',
  errorReauthenticationRequired: 'Please authenticate again.',
  errorCurrentPasswordInvalid: 'The current password is incorrect.',
  errorSettingsConflict: 'The settings changed elsewhere. Reload and try again.',
  errorLocalSetupRequired: 'The first password can only be set on the computer running DSH.',
  errorSetupLoginFailed: 'The password was saved, but automatic sign-in failed.',
  errorCsrfExpired: 'Page verification has expired. Refresh the page and try again.',
  errorInternal: 'Internal gateway error.',
  errorBodyTooLarge: 'The request body is too large.',
  errorInvalidContentLength: 'Invalid Content-Length header.',
  errorInvalidForm: 'Invalid form format.',
  errorJsonRequired: 'Content-Type must be application/json.',
  errorInvalidJson: 'Invalid JSON.',
  errorInvalidConfig: 'Invalid gateway configuration fields.',
  errorInvalidPasswordChange: 'Invalid password-change fields.',
  errorRemoteDirectoryBrowserRequired: 'The folder browser is available only through the remote gateway.',
  errorRemoteSettingsEditorRequired: 'The configuration-file editor is available only through the remote gateway.',
  errorInvalidDirectoryCreate: 'Invalid folder creation fields.',
  errorDirectoryPathInvalid: 'The folder path must be absolute: {path}',
  errorDirectoryUnreadable: 'The folder cannot be opened: {path}',
  errorDirectoryNameInvalid: 'Invalid folder name: {name}',
  errorDirectoryAlreadyExists: 'A file or folder already exists at: {path}',
  errorDirectoryCreateFailed: 'The folder could not be created: {path}',
  errorInvalidSettingsDocumentUpdate: 'Invalid configuration-file update fields.',
  errorSettingsDocumentUnavailable: 'The configuration file is unavailable.',
  errorSettingsDocumentUnreadable: 'The configuration file could not be read.',
  errorSettingsDocumentTooLarge: 'The configuration file must not exceed {maxBytes} bytes.',
  errorSettingsDocumentInvalidEncoding: 'The configuration file must be UTF-8 text.',
  errorSettingsDocumentFormatUnsupported: 'Only YAML and JSON configuration files can be edited remotely.',
  errorSettingsDocumentInvalid: 'The {format} configuration file is invalid.',
  errorSettingsDocumentConflict: 'The configuration file changed elsewhere. Reload it before saving.',
  errorSettingsDocumentBusy: 'The configuration file is currently being written. Try again.',
  errorPasswordTooShort: 'The password must contain at least 15 characters.',
  errorPasswordTooLong: 'The password must not exceed 1024 UTF-8 bytes.',
  errorPasswordAttemptLimited: 'Too many password operations. Try again in {seconds} seconds.',
  errorInvalidListenAddress: 'The listen address must be an IPv4 or IPv6 address: {address}',
  errorUnsafeListenAddress: 'The listen address cannot be a multicast or broadcast address: {address}',
  errorTlsPathsRequired: 'Both certificate and private-key paths are required when HTTPS is enabled.',
  errorTlsPathsAbsolute: 'HTTPS certificate and private-key paths must be absolute.',
  errorAllowlistWhitespace: 'IP allowlist entries cannot be empty or contain leading or trailing whitespace.',
  errorInvalidAllowlistEntry: 'Invalid IP allowlist entry: {entry}',
  errorInvalidAllowedHost: 'Invalid allowed Host: {host}',
  errorTlsFileNotRegular: 'The HTTPS {kind} path must refer to a regular file.',
  errorTlsFileUnreadable: 'The HTTPS {kind} file could not be opened.',
  errorTlsFileSizeInvalid: 'The HTTPS {kind} file must be between 1 byte and 1 MiB.',
  errorTlsFileReadIncomplete: 'The HTTPS {kind} file changed while it was being read.',
} as const

const zh: Record<GatewayTextKey, string> = {
  documentTitle: 'DSH访问认证',
  loginDescription: '请输入访问密码。',
  setupDescription: '首次使用前，请先为远程访问设置密码。',
  setupSuccessDescription: '远程访问密码已设置，可以继续进入 DSH。',
  setupUnavailableDescription: '远程网关尚未设置密码。',
  insecureWarning: '当前连接未使用 HTTPS，请只在可信局域网中输入密码。',
  accessPassword: '访问密码',
  passwordPlaceholder: '请输入密码',
  enter: '进入',
  setAccessPassword: '设置访问密码',
  minimumPasswordPlaceholder: '至少 15 个字符',
  confirmAccessPassword: '确认访问密码',
  confirmationPlaceholder: '再次输入密码',
  passwordHashHint: '密码只保存为加盐哈希，不会保存明文。',
  finishSetup: '完成设置',
  enterDsh: '进入 DSH',
  localSetupNotice: '请在运行 DSH 的电脑上打开下方 127.0.0.1 地址完成初始化。',
  localSetupTitle: '本机初始化地址',
  localSetupHint: '此地址只能在运行 DSH 的电脑上打开。',
  localSetupAddress: '本机初始化地址',
  incorrectPassword: '密码错误。',
  ipLocked: '此 IP 已被临时锁定，请在 {seconds} 秒后重试。',
  passwordBusy: '当前密码操作过多，请在 {seconds} 秒后重试。',
  incorrectPasswordLocked: '密码错误，此 IP 已被临时锁定，请在 {seconds} 秒后重试。',
  errorPasswordAlreadyConfigured: '网关密码已经设置。',
  errorPasswordMismatch: '两次输入的密码不一致。',
  errorAuthenticationRequired: '需要认证。',
  errorReauthenticationRequired: '需要重新认证。',
  errorCurrentPasswordInvalid: '当前密码不正确。',
  errorSettingsConflict: '设置已在其他位置发生变化，请重新加载后重试。',
  errorLocalSetupRequired: '首个密码只能在运行 DSH 的机器上设置。',
  errorSetupLoginFailed: '密码已保存，但自动登录失败。',
  errorCsrfExpired: '页面校验已失效，请刷新后重试。',
  errorInternal: '网关内部错误。',
  errorBodyTooLarge: '请求体过大。',
  errorInvalidContentLength: 'Content-Length 请求头无效。',
  errorInvalidForm: '表单格式无效。',
  errorJsonRequired: '需要 application/json。',
  errorInvalidJson: 'JSON 格式无效。',
  errorInvalidConfig: '网关配置字段无效。',
  errorInvalidPasswordChange: '密码修改字段无效。',
  errorRemoteDirectoryBrowserRequired: '文件夹浏览器只能通过远程网关使用。',
  errorRemoteSettingsEditorRequired: '配置文件编辑器只能通过远程网关使用。',
  errorInvalidDirectoryCreate: '新建文件夹字段无效。',
  errorDirectoryPathInvalid: '文件夹路径必须是绝对路径：{path}',
  errorDirectoryUnreadable: '无法打开文件夹：{path}',
  errorDirectoryNameInvalid: '文件夹名称无效：{name}',
  errorDirectoryAlreadyExists: '此位置已有同名文件或文件夹：{path}',
  errorDirectoryCreateFailed: '无法创建文件夹：{path}',
  errorInvalidSettingsDocumentUpdate: '配置文件更新字段无效。',
  errorSettingsDocumentUnavailable: '配置文件不可用。',
  errorSettingsDocumentUnreadable: '无法读取配置文件。',
  errorSettingsDocumentTooLarge: '配置文件不能超过 {maxBytes} 字节。',
  errorSettingsDocumentInvalidEncoding: '配置文件必须是 UTF-8 文本。',
  errorSettingsDocumentFormatUnsupported: '远程编辑器仅支持 YAML 和 JSON 配置文件。',
  errorSettingsDocumentInvalid: '{format} 配置文件格式无效。',
  errorSettingsDocumentConflict: '配置文件已在其他位置发生变化，请重新加载后再保存。',
  errorSettingsDocumentBusy: '配置文件正在被其他操作写入，请稍后重试。',
  errorPasswordTooShort: '密码至少需要 15 个字符。',
  errorPasswordTooLong: '密码不能超过 1024 个 UTF-8 字节。',
  errorPasswordAttemptLimited: '密码操作过于频繁，请在 {seconds} 秒后重试。',
  errorInvalidListenAddress: '监听地址必须是 IPv4 或 IPv6 地址：{address}',
  errorUnsafeListenAddress: '监听地址不能是组播或广播地址：{address}',
  errorTlsPathsRequired: '启用 HTTPS 时必须同时配置证书路径和私钥路径。',
  errorTlsPathsAbsolute: 'HTTPS 证书路径和私钥路径必须是绝对路径。',
  errorAllowlistWhitespace: 'IP 白名单条目不能为空，也不能包含首尾空格。',
  errorInvalidAllowlistEntry: '无效的 IP 白名单条目：{entry}',
  errorInvalidAllowedHost: '无效的允许访问 Host：{host}',
  errorTlsFileNotRegular: 'HTTPS {kind} 路径必须指向普通文件。',
  errorTlsFileUnreadable: '无法打开 HTTPS {kind} 文件。',
  errorTlsFileSizeInvalid: 'HTTPS {kind} 文件大小必须在 1 字节到 1 MiB 之间。',
  errorTlsFileReadIncomplete: '读取 HTTPS {kind} 文件期间文件发生了变化。',
}

const dictionaries: Record<GatewayLocale, Record<GatewayTextKey, string>> = { en, zh }

const errorKeys: Readonly<Record<string, GatewayTextKey>> = {
  PASSWORD_ALREADY_CONFIGURED: 'errorPasswordAlreadyConfigured',
  PASSWORD_CONFIRMATION_MISMATCH: 'errorPasswordMismatch',
  AUTH_REQUIRED: 'errorAuthenticationRequired',
  REAUTHENTICATION_REQUIRED: 'errorReauthenticationRequired',
  CURRENT_PASSWORD_INVALID: 'errorCurrentPasswordInvalid',
  SETTINGS_CONFLICT: 'errorSettingsConflict',
  LOCAL_SETUP_REQUIRED: 'errorLocalSetupRequired',
  SETUP_LOGIN_FAILED: 'errorSetupLoginFailed',
  CSRF_TOKEN_INVALID: 'errorCsrfExpired',
  INTERNAL_ERROR: 'errorInternal',
  BODY_TOO_LARGE: 'errorBodyTooLarge',
  INVALID_CONTENT_LENGTH: 'errorInvalidContentLength',
  INVALID_CONTENT_TYPE: 'errorInvalidForm',
  JSON_CONTENT_TYPE_REQUIRED: 'errorJsonRequired',
  INVALID_JSON: 'errorInvalidJson',
  INVALID_CONFIG: 'errorInvalidConfig',
  INVALID_PASSWORD_CHANGE: 'errorInvalidPasswordChange',
  REMOTE_DIRECTORY_BROWSER_REQUIRED: 'errorRemoteDirectoryBrowserRequired',
  REMOTE_SETTINGS_EDITOR_REQUIRED: 'errorRemoteSettingsEditorRequired',
  INVALID_DIRECTORY_CREATE: 'errorInvalidDirectoryCreate',
  DIRECTORY_PATH_INVALID: 'errorDirectoryPathInvalid',
  DIRECTORY_UNREADABLE: 'errorDirectoryUnreadable',
  DIRECTORY_NAME_INVALID: 'errorDirectoryNameInvalid',
  DIRECTORY_ALREADY_EXISTS: 'errorDirectoryAlreadyExists',
  DIRECTORY_CREATE_FAILED: 'errorDirectoryCreateFailed',
  INVALID_SETTINGS_DOCUMENT_UPDATE: 'errorInvalidSettingsDocumentUpdate',
  SETTINGS_DOCUMENT_UNAVAILABLE: 'errorSettingsDocumentUnavailable',
  SETTINGS_DOCUMENT_UNREADABLE: 'errorSettingsDocumentUnreadable',
  SETTINGS_DOCUMENT_TOO_LARGE: 'errorSettingsDocumentTooLarge',
  SETTINGS_DOCUMENT_INVALID_ENCODING: 'errorSettingsDocumentInvalidEncoding',
  SETTINGS_DOCUMENT_FORMAT_UNSUPPORTED: 'errorSettingsDocumentFormatUnsupported',
  SETTINGS_DOCUMENT_INVALID: 'errorSettingsDocumentInvalid',
  SETTINGS_DOCUMENT_CONFLICT: 'errorSettingsDocumentConflict',
  SETTINGS_DOCUMENT_BUSY: 'errorSettingsDocumentBusy',
  PASSWORD_TOO_SHORT: 'errorPasswordTooShort',
  PASSWORD_TOO_LONG: 'errorPasswordTooLong',
  PASSWORD_ATTEMPT_LIMITED: 'errorPasswordAttemptLimited',
  INVALID_LISTEN_ADDRESS: 'errorInvalidListenAddress',
  UNSAFE_LISTEN_ADDRESS: 'errorUnsafeListenAddress',
  TLS_PATHS_REQUIRED: 'errorTlsPathsRequired',
  TLS_PATHS_NOT_ABSOLUTE: 'errorTlsPathsAbsolute',
  ALLOWLIST_ENTRY_WHITESPACE: 'errorAllowlistWhitespace',
  INVALID_ALLOWLIST_ENTRY: 'errorInvalidAllowlistEntry',
  INVALID_ALLOWED_HOST: 'errorInvalidAllowedHost',
  TLS_FILE_NOT_REGULAR: 'errorTlsFileNotRegular',
  TLS_FILE_UNREADABLE: 'errorTlsFileUnreadable',
  TLS_FILE_SIZE_INVALID: 'errorTlsFileSizeInvalid',
  TLS_FILE_READ_INCOMPLETE: 'errorTlsFileReadIncomplete',
}

/** 与 DSH 一致：显式设置优先，其次浏览器语言，均不可用时回退英文。 */
export function resolveGatewayLocale(
  preference: unknown,
  acceptLanguage: string | readonly string[] | undefined,
): GatewayLocale {
  if (preference === 'zh' || preference === 'en') return preference
  const header = typeof acceptLanguage === 'string' ? acceptLanguage : acceptLanguage?.join(',')
  if (header === undefined) return 'en'
  const candidates = header.split(',').map((part, index) => {
    const [tag = '', ...parameters] = part.trim().split(';')
    const qualityText = parameters.find(value => value.trim().startsWith('q='))?.trim().slice(2)
    const quality = qualityText === undefined ? 1 : Number(qualityText)
    return { tag, quality: Number.isFinite(quality) ? quality : 0, index }
  }).filter(candidate => candidate.quality > 0)
    .sort((left, right) => right.quality - left.quality || left.index - right.index)
  for (const candidate of candidates) {
    const primary = candidate.tag.toLowerCase().split('-', 1)[0]
    if (primary === 'zh' || primary === 'en') return primary
  }
  return 'en'
}

export function gatewayText(locale: GatewayLocale, key: GatewayTextKey, params?: TextParams): string {
  const template = dictionaries[locale][key]
  if (params === undefined) return template
  return template.replace(/\{(\w+)\}/g, (match, name: string) =>
    name in params ? String(params[name]) : match)
}

export function gatewayErrorText(
  locale: GatewayLocale,
  code: string,
  fallback: string,
  params?: TextParams,
): string {
  const key = errorKeys[code]
  return key === undefined ? fallback : gatewayText(locale, key, params)
}

/** 带稳定错误码的输入校验错误，HTTP 层再按当前 DSH 语言渲染。 */
export class GatewayValidationError extends TypeError {
  constructor(
    readonly code: string,
    message: string,
    readonly params?: TextParams,
  ) {
    super(message)
    this.name = 'GatewayValidationError'
  }
}
