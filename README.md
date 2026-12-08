# Hex-Shot · 3D 弹射打靶 H5 小游戏

基于 **Three.js + Vite + TypeScript** 构建的轻量 3D 网页弹射打靶小游戏，支持桌面键鼠与移动端触屏即点即玩。

- **在线试玩（GitHub Pages）**：https://vicair.github.io/Hex-Shot/

## 玩法操作
- **瞄准蓄力**：按住画布向后拖拽蓄力，实时显示 3D 抛物线预览与落点环；轨迹锁中靶标时高亮绿光提示。
- **发射击靶**：松开鼠标/手指发射能量球，连续命中叠加连击倍率，清空当前波次奖励额外弹药进入下一波。
- **取消 / 重开**：拖拽中按鼠标右键或 `Esc` 取消蓄力；按 `R` 或点击「重开」重置整局。

## 工程亮点
- **零第三方物理引擎**：纯 TypeScript 实现轻量化抛物线积分与扫掠线段-球体碰撞检测（防高速穿模），附零依赖原生单元测试（`tests/physics.test.ts`）。
- **Three.js `Raycaster` 平面投射**：屏幕坐标归一化（NDC）投射至水平瞄准面，一套 Pointer Events 兼容键鼠与触屏（`touch-action: none`）。
- **Web 端性能与稳定性**：`requestAnimationFrame` + `dt` 步长钳制（防切后台瞬移）、`pixelRatio <= 2` 限制防手机过热、`three` 独立分包缓存（首包 gzip 约 133 KB）与退出/重开显存 `dispose()` 回收。

## 本地运行
```bash
npm install
npm run dev      # 启动本地开发预览
npm test         # 运行弹道与碰撞单元测试
npm run build    # TypeScript 严格校验并打包至 dist/
npm run preview  # 本地预览生产构建产物
```
