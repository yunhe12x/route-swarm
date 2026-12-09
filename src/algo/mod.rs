//! 单机器人算法：
//! - util:    SCC、反向 BFS / Dijkstra 等图工具
//! - single:  BFS / Dijkstra / A* / Weighted A*（带搜索轨迹，用于可视化）
//! - dynamic: D* Lite 增量重规划
//! - pareto:  双目标帕累托最短路（多目标建模）
//! - more:    Bellman-Ford / 双向 Dijkstra / GBFS / Beam / IDA* / ALT / Floyd / CH / ACO
//! - moo:     NSGA-II 多目标进化（对照精确帕累托前沿）
//! - theory:  边介数（瓶颈）、平均跳距（排队论吞吐上界）
pub mod dynamic;
pub mod more;
pub mod moo;
pub mod pareto;
pub mod theory;
pub mod single;
pub mod util;
