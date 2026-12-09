# route_core — 仓储 AMR 拓扑路径规划

**在线体验：<https://yunhe12x.github.io/route-swarm/>**

在同一张真实仓库拓扑图（`data/map_HFPD_1_3qc.json`，805 节点 / 2101 有向边）上，
按**六层建模框架**系统地实现、证明并对比各类路径规划方法，配套一个可视化网站。

| 层 | 研究问题 | 本项目实现（Rust） | 关键结论 |
|---|---|---|---|
| L1 问题建模 | 优化什么目标 | 双目标帕累托标签法 `algo/pareto.rs`、NSGA-II `algo/moo.rs` | 多走 0.1 m 少转 4 次弯；存在加权和找不到的非支撑点 |
| L2 路径搜索 | 如何找到可行路径 | BFS / Dijkstra / A* / wA* `algo/single.rs`；Bellman-Ford、双向 Dijkstra、GBFS、束搜索、IDA*、ALT、Floyd、收缩层次 CH、蚁群 `algo/more.rs`；D* Lite `algo/dynamic.rs`；生产用 `astar.rs` | A* 少扩展 2.6×、可证最优；D* Lite 重规划少扩展一个数量级 |
| L3 多机器人协调 | 如何消除冲突 | 时空 A*、预约基线、PP、CBS、ECBS、PIBT、LaCAM、联合状态 A*、RHCR `mapf/` | CBS 最优但规模受限；PP 撑到更高密度；预约策略在双向通道会死锁 |
| L4 组合优化 | 如何搜索高质量解 | 匈牙利 + 对偶证书 `opt/assign.rs`、模拟退火 `opt/sa.rs`；拍卖、最小费用流、2-opt、禁忌搜索、遗传算法 `opt/more.rs` | 指派全单模 ⇒ 精确多项式；SA 在大规模短预算下有可测差距 |
| L5 长期动态决策 | 如何适应拥堵与任务变化 | Q-learning / 值迭代 `rl/qlearn.rs`；随机 MDP 上的值迭代、策略迭代、SARSA、Expected SARSA、Dyna-Q `rl/more.rs`；拥堵学习 + PP `mapf/hybrid.rs` | 学习层提高可解率，安全性由规划层保证 |
| L6 理论分析 | 何时可解、何时困难 | 边介数、平均跳距 `algo/theory.rs` | 学到的价格 ≈ 结构介数（ρ≈0.73）；Little 定律吞吐上界 |

## 快速开始（pixi）

```bash
pixi run test-rs       # 正确性测试：A*≡Dijkstra、CBS≤PP 且无冲突、匈牙利≡暴力枚举、D* Lite≡A*
pixi run experiments   # 运行全部实验 → web/data/*.json
pixi run sweeps        # 参数扫描（各方法 vs 最优 / 理论界）→ web/data/{single2,moo,mapf2,assign2,rl2}.json
pixi run serve         # 浏览器打开 http://localhost:8765/web/
pixi run demo-py       # Python 接入（PyO3）
```

## 结构

```
data/map_HFPD_1_3qc.json 真实仓库拓扑图（805 节点 / 2101 有向边），所有实验与测试的数据源
src/graph.rs, loader.rs   数据接口层：CSR 正/反向邻接 + GraphView trait；JSON loader
src/astar.rs              生产用高性能 A*（可复用工作区，~8 µs/查询）
src/algo/                 单车搜索、D* Lite、帕累托、SCC / 介数等图论工具
src/mapf/                 时空 A*、预约、PP、CBS、混合、Lifelong RHCR
src/opt/                  匈牙利算法、模拟退火
src/rl/                   Q-learning、值迭代
src/py.rs                 Python 绑定（feature = "python"）
src/bin/experiments.rs    全部实验（固定随机种子，可复现）
src/bin/sweeps.rs         参数扫描：差距随 w / 束宽 / N / ε / 预算 / 打滑概率 / 拥堵倍数的变化
tests/algorithms.rs       正确性测试
tests/more.rs             新增算法测试：CH/ALT/IDA*/Floyd/BF ≡ Dijkstra，MCF/拍卖 ≡ 匈牙利，ECBS ≤ w·LB，PI ≡ VI
web/index.html            可视化网站：每个算法节 = 规格卡 → 交互实验台 → 证明 / 批量实验 / 代码
web/specs.js              18 个算法的统一规格（问题、目标、评估函数、前提、保证、复杂度、失效情形）
web/engine.js             交互实验台用的 JS 同构移植（A*/D* Lite/帕累托/PP/CBS/匈牙利/SA/值迭代/Q-learning）
web/concepts.js           术语直觉（悬停解释 + 术语卡）、实验台读图说明、保证阶梯与证书检查器、建模演化与方法相图
web/zoo.js                差距全景（参数扫描图）与 RL 适用范围（含浏览器内打滑 MDP 实验台）
web/app.js, style.css     页面逻辑与样式；web/data/*.json 为 Rust 批量实验输出
```

网站的批量统计全部来自 Rust（`web/data/*.json`）；页面上的交互实验台（点击地图设起终点、封路、调机器人数等）
由 `web/engine.js` 在浏览器里即时计算，算法与 `src/` 中的 Rust 实现同构，并已核对结果一致
（A* ≡ Dijkstra、D* Lite ≡ 从头搜索、帕累托前沿与 Rust 完全相同、匈牙利 primal = dual）。

## 地图格式要点

- `floorList[0].nodeList`：节点 `nodeLabel`、`xCoordinate`/`yCoordinate`（米）
- `edgeList`：有向边 `beginNodeLabel → endNodeLabel`，双向通道拆成两条；代价 = `edgeLength × edgeWeight`
- 图有 5 个强连通分量（最大 448 节点），跨分量不可达；多机实验在最大分量内采样
