"""Python 算法层接入示例。"""
import sys, time, math
import route_core

g = route_core.Graph.from_json(sys.argv[1] if len(sys.argv) > 1 else "data/map_HFPD_1_3qc.json")
print(f"nodes={g.num_nodes} edges={g.num_edges}")

# 1) 直接调用 Rust A*
# 选从 "1" 出发最远的可达点（地图有多个不连通区域）
goal = max((l for l in g.labels if g.astar("1", l)), key=lambda l: g.astar("1", l)["cost"])
r = g.astar("1", goal)
print("path:", r["nodes"], "cost=%.3f" % r["cost"])

# 2) 临时封路：封掉路径上第一条边再规划
r2 = g.astar("1", goal, blocked_edges=[r["edges"][0]])
print("detour cost:", r2 and round(r2["cost"], 3))

# 3) Python 算法层：拿到原始数组，自定义代价（例：按限速转换成时间），写回 Rust 再求解
src, dst, length, weight, cost = g.edge_arrays()
g.set_costs([l * w / 1.5 for l, w in zip(length, weight)])
print("time-based cost:", round(g.astar("1", goal)["cost"], 3))

# 4) 批量查询性能
n = g.num_nodes
pairs = [((k * 2654435761) % n, (k * 40503 + 17) % n) for k in range(100_000)]
t = time.perf_counter()
costs = g.astar_batch_cost(pairs)
dt = time.perf_counter() - t
print(f"batch 100k: {dt*1e3:.1f} ms, {dt*1e6/len(pairs):.2f} us/query, "
      f"reachable={sum(map(math.isfinite, costs))}")
