/* ============================================================
   管道应用 - 云同步配置（腾讯云 EdgeOne Pages KV）
   ============================================================
   一般不用改。部署到 EdgeOne Pages 后会自动通过 /api/notes 同步。

   如果你在本地双击 index.html 打开（file://），想测试云同步，
   可把 API_PATH 改成你线上站点的完整地址，例如：
   API_PATH: "https://你的站点.edgeone.app/api/notes"
   ============================================================ */
window.APP_CONFIG = {
  API_PATH: "/api/notes",   // 备注同步路径（对应 functions/api/notes.js）
  API_BASE: "",             // 一般留空即可（用相对路径）。本地 file:// 测试时可填线上完整域名，如 https://你的站点.edgeone.app
  CLOUD_ENABLED: true       // 设为 false 则只用本地存储，不联网
};
