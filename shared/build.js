/* 构建标记 — 由 tools/pack-store.cjs 在打「商店版」时改写，请勿手改。
 *
 *   store = false  自托管版（GitHub Release 分发）
 *                  保留 GitHub 更新检查、zip 下载、install-autoupdate.bat 引导
 *   store = true   Microsoft Edge 加载项商店版
 *                  更新由商店负责；关闭自更新检查，且不申请 downloads 权限
 *
 * 这个文件必须排在内容脚本、弹窗、设置页脚本之前加载。
 */
(function (root) {
  root.DXT_BUILD = {
    store: false, // @dxt-store-flag
    // 商店详情页地址（上架后由 pack-store --store-url 填入，未上架时为空）
    storeUrl: '',
  };
})(typeof self !== 'undefined' ? self : this);
