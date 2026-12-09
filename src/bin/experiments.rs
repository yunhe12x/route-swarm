//! 在同一张地图上运行全部实验，结果写入 web/data/*.json 供网页可视化。
//! 运行：cargo run --release --bin experiments [-- map.json out_dir]

use route_core::algo::{dynamic, pareto, single, theory, util};
use route_core::mapf::{
    cbs::cbs, hybrid::learned_pp, lifelong, pp::prioritized, reservation, st_astar::Params, Instance, Solution,
};
use route_core::opt::{assign::{greedy, hungarian}, sa};
use route_core::rl::qlearn;
use route_core::rng::Rng;
use route_core::*;
use serde_json::{json, Value};
use std::time::{Duration, Instant};

fn write(dir: &str, name: &str, v: &Value) {
    let p = format!("{dir}/{name}.json");
    std::fs::write(&p, serde_json::to_string(v).unwrap()).unwrap();
    println!("  → {p}");
}

fn mean(v: &[f64]) -> f64 {
    let f: Vec<f64> = v.iter().copied().filter(|x| x.is_finite()).collect();
    if f.is_empty() { f64::NAN } else { f.iter().sum::<f64>() / f.len() as f64 }
}
fn r3(x: f64) -> Value {
    if x.is_finite() { json!((x * 1000.0).round() / 1000.0) } else { Value::Null }
}

fn instance(g: &Graph, pool: &[u32], n: usize, rng: &mut Rng) -> (Instance, Vec<Vec<u32>>) {
    let starts = rng.sample(pool, n);
    let goals = rng.sample(pool, n);
    let h = goals.iter().map(|&t| util::bfs_hops_to(g, t)).collect();
    (Instance { starts, goals }, h)
}

fn sol_json(s: &Solution) -> Value {
    json!({"success": s.success, "soc": s.soc, "makespan": s.makespan, "ms": r3(s.runtime_ms),
           "hl": s.hl_nodes, "ll": s.ll_expanded, "note": s.note, "paths": s.paths})
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    let map = args.get(1).map(String::as_str).unwrap_or("data/map_HFPD_1_3qc.json");
    let out = args.get(2).map(String::as_str).unwrap_or("web/data");
    std::fs::create_dir_all(out).unwrap();
    let g = load_map_json(map, 0).unwrap();
    let (comp, comps) = util::scc(&g);
    let big = &comps[0];
    let n = g.num_nodes();
    println!("graph: {n} nodes, {} edges, {} SCCs (largest {})", g.edges.len(), comps.len(), big.len());

    // ---------------- graph ----------------
    let mut hop_diam = 0;
    for &s in big.iter().step_by(7) {
        let h = util::bfs_hops_to(&g, s);
        hop_diam = hop_diam.max(big.iter().map(|&v| h[v as usize]).max().unwrap());
    }
    let out_deg: Vec<u32> = (0..n).map(|u| g.offsets[u + 1] - g.offsets[u]).collect();
    let two_way = g.edges.iter().filter(|e| g.edges.iter().any(|f| f.src == e.dst && f.dst == e.src)).count();
    write(out, "graph", &json!({
        "labels": g.labels, "x": g.nodes.iter().map(|p| p.x).collect::<Vec<_>>(),
        "y": g.nodes.iter().map(|p| p.y).collect::<Vec<_>>(),
        "src": g.edges.iter().map(|e| e.src).collect::<Vec<_>>(), "dst": g.edges.iter().map(|e| e.dst).collect::<Vec<_>>(),
        "len": g.edges.iter().map(|e| e.length).collect::<Vec<_>>(), "w": g.edges.iter().map(|e| e.weight).collect::<Vec<_>>(),
        "comp": comp, "comp_sizes": comps.iter().map(|c| c.len()).collect::<Vec<_>>(),
        "h_scale": g.h_scale, "hop_diameter": hop_diam, "two_way_edges": two_way,
        "out_degree_hist": (0..=6).map(|d| out_deg.iter().filter(|&&x| x == d).count()).collect::<Vec<_>>(),
    }));
    let tmax = (hop_diam * 4).max(256);

    // ---------------- E1 single-robot ----------------
    println!("E1 single-robot search");
    let mut rng = Rng::new(11);
    let algos: [(&str, f64); 5] = [("BFS", -1.0), ("Dijkstra", 0.0), ("A*", 1.0), ("wA* (w=1.5)", 1.5), ("wA* (w=3)", 3.0)];
    let mut acc: Vec<(Vec<f64>, Vec<f64>, Vec<f64>, Vec<f64>)> = vec![Default::default(); algos.len()];
    for _ in 0..2000 {
        let p = rng.sample(big, 2);
        let opt = single::best_first(&g, p[0], p[1], 0.0, false).cost;
        for (k, &(_, w)) in algos.iter().enumerate() {
            let t = if w < 0.0 { single::bfs(&g, p[0], p[1], false) } else { single::best_first(&g, p[0], p[1], w, false) };
            acc[k].0.push(t.expanded as f64);
            acc[k].1.push(t.micros);
            acc[k].2.push(t.cost / opt);
            acc[k].3.push(t.hops as f64);
        }
    }
    // 示例查询：选一个长距离 pair
    let (mut ex_s, mut ex_t, mut far) = (big[0], big[1], 0.0);
    for _ in 0..300 {
        let p = rng.sample(big, 2);
        let c = single::best_first(&g, p[0], p[1], 0.0, false).cost;
        if c > far { far = c; ex_s = p[0]; ex_t = p[1]; }
    }
    let traces: Vec<Value> = algos.iter().map(|&(name, w)| {
        let t = if w < 0.0 { single::bfs(&g, ex_s, ex_t, true) } else { single::best_first(&g, ex_s, ex_t, w, true) };
        json!({"name": name, "path": t.path, "order": t.order, "cost": r3(t.cost), "hops": t.hops, "expanded": t.expanded})
    }).collect();
    // 高性能 Searcher 基准
    let mut s = Searcher::new(n);
    let qs: Vec<Vec<u32>> = (0..100_000).map(|_| rng.sample(big, 2)).collect();
    let t0 = Instant::now();
    for q in &qs { s.search(&g, q[0], q[1], |_| false); }
    let fast_us = t0.elapsed().as_secs_f64() * 1e6 / qs.len() as f64;
    write(out, "single", &json!({
        "summary": algos.iter().enumerate().map(|(k, &(name, w))| json!({
            "name": name, "w": w, "expanded": r3(mean(&acc[k].0)), "us": r3(mean(&acc[k].1)),
            "ratio_mean": r3(mean(&acc[k].2)), "ratio_max": r3(acc[k].2.iter().cloned().fold(0.0, f64::max)),
            "hops": r3(mean(&acc[k].3)),
            "optimal_pct": r3(acc[k].2.iter().filter(|&&r| r < 1.0 + 1e-9).count() as f64 / acc[k].2.len() as f64 * 100.0),
        })).collect::<Vec<_>>(),
        "example": {"start": ex_s, "goal": ex_t, "traces": traces},
        "fast_searcher_us": r3(fast_us), "queries": 2000,
    }));

    // ---------------- E2 dynamic ----------------
    println!("E2 dynamic replanning (D* Lite)");
    let mut rng = Rng::new(22);
    let mut rows = Vec::new();
    let mut example = Value::Null;
    let mut best_len = 0;
    for _ in 0..60 {
        let p = rng.sample(big, 2);
        let Some(sc) = dynamic::run_scenario(&g, p[0], p[1], 6, 3) else { continue };
        if sc.events.len() >= 3 && sc.initial_path.len() > best_len {
            best_len = sc.initial_path.len();
            example = json!({"start": sc.start, "goal": sc.goal, "initial_path": sc.initial_path, "traveled": sc.traveled,
                "events": sc.events.iter().map(|e| json!({"at": e.at, "edge": e.blocked_edge, "path": e.path,
                    "dstar": e.dstar_expanded, "astar": e.astar_expanded, "cost": r3(e.new_cost)})).collect::<Vec<_>>()});
        }
        for (k, e) in sc.events.iter().enumerate() {
            rows.push(json!({"k": k + 1, "dstar": e.dstar_expanded, "astar": e.astar_expanded,
                "dstar_us": r3(e.dstar_us), "astar_us": r3(e.astar_us)}));
        }
        rows.push(json!({"k": 0, "dstar": sc.dstar_initial, "astar": sc.astar_initial}));
    }
    write(out, "dynamic", &json!({"events": rows, "example": example}));

    // ---------------- E3 MAPF density sweep ----------------
    println!("E3 MAPF density sweep");
    let densities = [4usize, 8, 12, 16, 24, 32, 48, 64];
    let per = 10;
    let mut sweep = Vec::new();
    let mut ex_inst = Value::Null;
    for &na in &densities {
        let mut rng = Rng::new(1000 + na as u64);
        let mut res: Vec<(String, Vec<Solution>)> =
            ["Independent", "Reservation", "Reservation+Detour", "PP", "CBS"].iter().map(|s| (s.to_string(), vec![])).collect();
        let mut lbs = vec![];
        for _ in 0..per {
            let (inst, h) = instance(&g, big, na, &mut rng);
            let ind = reservation::independent(&g, &inst, &h);
            lbs.push(ind.soc as f64);
            let ex = reservation::execute(&g, &inst, &h, 4000);
            let exd = reservation::execute_with(&g, &inst, &h, 4000, Some(3));
            let order: Vec<usize> = (0..na).collect();
            let pp = prioritized(&g, &inst, &order, &h, &Params { tmax, ..Default::default() });
            let c = cbs(&g, &inst, &h, tmax, Duration::from_millis(1500));
            if na == 12 && ex_inst.is_null() && c.success && pp.success {
                ex_inst = json!({"starts": inst.starts, "goals": inst.goals, "independent": sol_json(&ind),
                    "reservation": sol_json(&ex), "detour": sol_json(&exd), "pp": sol_json(&pp), "cbs": sol_json(&c)});
            }
            res[0].1.push(ind);
            res[1].1.push(ex);
            res[2].1.push(exd);
            res[3].1.push(pp);
            res[4].1.push(c);
        }
        let row: Vec<Value> = res.iter().map(|(name, sols)| {
            let ok: Vec<usize> = (0..sols.len()).filter(|&i| sols[i].success).collect();
            json!({"algo": name,
                "success": ok.len() as f64 / sols.len() as f64,
                "soc_ratio": r3(mean(&ok.iter().map(|&i| sols[i].soc as f64 / lbs[i]).collect::<Vec<_>>())),
                "makespan": r3(mean(&ok.iter().map(|&i| sols[i].makespan as f64).collect::<Vec<_>>())),
                "ms": r3(mean(&sols.iter().map(|s| s.runtime_ms).collect::<Vec<_>>())),
                "conflicts": if name == "Independent" { r3(mean(&sols.iter().map(|s| s.hl_nodes as f64).collect::<Vec<_>>())) } else { Value::Null },
                "hl": r3(mean(&sols.iter().map(|s| s.hl_nodes as f64).collect::<Vec<_>>())),
            })
        }).collect();
        println!("  n={na:3}: {}", row.iter().map(|r| format!("{}={:.0}%", r["algo"].as_str().unwrap(), r["success"].as_f64().unwrap() * 100.0)).collect::<Vec<_>>().join(" "));
        sweep.push(json!({"n": na, "rows": row}));
    }
    write(out, "mapf", &json!({"densities": densities, "per": per, "tmax": tmax, "sweep": sweep, "example": ex_inst}));

    // ---------------- E4 assignment (math optimisation) ----------------
    println!("E4 task assignment (Hungarian vs greedy)");
    let mut rng = Rng::new(44);
    let mut arows = Vec::new();
    for &na in &[5usize, 10, 20, 40, 80] {
        let mut gaps = vec![];
        let mut ms = vec![];
        let mut dualgap = 0.0f64;
        for _ in 0..20 {
            let robots = rng.sample(big, na);
            let tasks = rng.sample(big, na);
            let a: Vec<Vec<f64>> = robots.iter().map(|&r| {
                let d = util::dijkstra_all(&g, r, false);
                tasks.iter().map(|&t| d[t as usize]).collect()
            }).collect();
            let t0 = Instant::now();
            let h = hungarian(&a);
            ms.push(t0.elapsed().as_secs_f64() * 1e3);
            let gr = greedy(&a);
            gaps.push(gr.cost / h.cost - 1.0);
            dualgap = dualgap.max((h.cost - h.dual).abs());
        }
        arows.push(json!({"n": na, "greedy_gap_mean": r3(mean(&gaps) * 100.0),
            "greedy_gap_max": r3(gaps.iter().cloned().fold(0.0, f64::max) * 100.0), "ms": r3(mean(&ms)), "dual_gap": dualgap}));
    }
    // MAPD：分配 + PP
    let na = 16;
    let robots = rng.sample(big, na);
    let tasks = rng.sample(big, na);
    let hops: Vec<Vec<u32>> = tasks.iter().map(|&t| util::bfs_hops_to(&g, t)).collect();
    let a: Vec<Vec<f64>> = robots.iter().map(|&r| hops.iter().map(|h| h[r as usize] as f64).collect()).collect();
    let mut mapd = Vec::new();
    for (name, asg) in [("Hungarian", hungarian(&a)), ("Greedy", greedy(&a))] {
        let goals: Vec<u32> = asg.assign.iter().map(|&j| tasks[j]).collect();
        let h: Vec<Vec<u32>> = asg.assign.iter().map(|&j| hops[j].clone()).collect();
        let inst = Instance { starts: robots.clone(), goals };
        let order: Vec<usize> = (0..na).collect();
        let pp = prioritized(&g, &inst, &order, &h, &Params { tmax, ..Default::default() });
        mapd.push(json!({"name": name, "assign_cost": asg.cost, "pp": sol_json(&pp), "goals": inst.goals}));
    }
    write(out, "assign", &json!({"rows": arows, "mapd": {"robots": robots, "tasks": tasks, "runs": mapd}}));

    // ---------------- E5 RL ----------------
    println!("E5 RL: Q-learning & value iteration");
    let goal = big[big.len() / 2];
    let vi = qlearn::value_iteration(&g, goal, 5000);
    let mut qruns = Vec::new();
    for (alpha, eps) in [(0.5, 0.1), (0.5, 0.3), (1.0, 0.2)] {
        let t0 = Instant::now();
        let (c, v) = qlearn::q_learning(&g, goal, 30_000, alpha, eps, 500, 5);
        qruns.push(json!({"alpha": alpha, "eps": eps, "episodes": c.episodes, "success": c.success,
            "gap": c.gap.iter().map(|&x| r3(x)).collect::<Vec<_>>(), "v_err": c.v_err.iter().map(|&x| r3(x)).collect::<Vec<_>>(),
            "secs": r3(t0.elapsed().as_secs_f64()),
            "final_v": if alpha == 0.5 && eps == 0.3 { json!(v.iter().map(|&x| if x.is_finite() && x < 999.0 { r3(x) } else { Value::Null }).collect::<Vec<_>>()) } else { Value::Null }}));
    }
    let dstar = util::dijkstra_all(&g, goal, true);
    write(out, "rl", &json!({"goal": goal, "vi": vi, "q": qruns,
        "dstar": dstar.iter().map(|&x| r3(x)).collect::<Vec<_>>()}));

    // ---------------- E6 hybrid ----------------
    println!("E6 hybrid: congestion-learning + PP");
    let mut hrows = Vec::new();
    let mut hcurve = Value::Null;
    for &na in &[32usize, 48, 64, 80, 96] {
        let mut rng = Rng::new(6000 + na as u64);
        let mut stats: Vec<(Vec<bool>, Vec<f64>, Vec<f64>)> = vec![Default::default(); 3];
        for k in 0..8 {
            let (inst, h) = instance(&g, big, na, &mut rng);
            let lb = reservation::independent(&g, &inst, &h).soc as f64;
            let order: Vec<usize> = (0..na).collect();
            let pp = prioritized(&g, &inst, &order, &h, &Params { tmax, ..Default::default() });
            let (rr, _, _) = learned_pp(&g, &inst, &h, 20, 0.0, 0.0, false, tmax, 77 + k);
            let (lp, logs, pen) = learned_pp(&g, &inst, &h, 20, 0.5, 0.3, true, tmax, 77 + k);
            for (i, s) in [pp, rr, lp.clone()].iter().enumerate() {
                stats[i].0.push(s.success);
                if s.success { stats[i].1.push(s.soc as f64 / lb); }
                stats[i].2.push(s.runtime_ms);
            }
            if na == 64 && k == 0 {
                let (_, rlogs, _) = learned_pp(&g, &inst, &h, 20, 0.0, 0.0, false, tmax, 77 + k);
                hcurve = json!({"learned": logs.iter().map(|l| json!({"r": l.round, "ok": l.success, "planned": l.planned, "best": l.best_soc})).collect::<Vec<_>>(),
                    "restart": rlogs.iter().map(|l| json!({"r": l.round, "ok": l.success, "planned": l.planned, "best": l.best_soc})).collect::<Vec<_>>(),
                    "penalty": pen.iter().map(|&p| r3(p)).collect::<Vec<_>>(), "lb": lb, "solution": sol_json(&lp)});
            }
        }
        let names = ["PP (fixed order)", "PP + random restarts", "Learned congestion + PP"];
        let row: Vec<Value> = (0..3).map(|i| json!({"algo": names[i],
            "success": stats[i].0.iter().filter(|&&b| b).count() as f64 / stats[i].0.len() as f64,
            "soc_ratio": r3(mean(&stats[i].1)), "ms": r3(mean(&stats[i].2))})).collect();
        println!("  n={na}: {}", row.iter().map(|r| format!("{:.0}%", r["success"].as_f64().unwrap() * 100.0)).collect::<Vec<_>>().join(" / "));
        hrows.push(json!({"n": na, "rows": row}));
    }
    write(out, "hybrid", &json!({"sweep": hrows, "curve": hcurve}));

    // ---------------- E7 lifelong ----------------
    println!("E7 lifelong MAPF throughput");
    let steps = 400;
    let mut lrows = Vec::new();
    let mut lcurves = Vec::new();
    let mut frames = Value::Null;
    for &na in &[8usize, 16, 32, 48, 64, 96] {
        let mut row = json!({"n": na});
        for (name, pol) in [("Reservation", lifelong::Policy::Reservation { detour: None }),
                            ("Reservation+Detour", lifelong::Policy::Reservation { detour: Some(3) }),
                            ("RHCR (w=10,h=5)", lifelong::Policy::Rhcr { window: 10, horizon: 5 })] {
            let mut th = vec![];
            let mut dl = 0;
            let mut col = 0;
            for seed in 0..3 {
                let keep = if na == 32 && seed == 0 { 200 } else { 0 };
                let r = lifelong::simulate(&g, big, na, steps, pol, 900 + seed, keep);
                th.push(r.throughput);
                dl += r.deadlocked_at.is_some() as usize;
                col += r.collisions;
                if na == 32 && seed == 0 {
                    lcurves.push(json!({"algo": name, "cumulative": r.cumulative, "deadlock": r.deadlocked_at}));
                    if matches!(pol, lifelong::Policy::Rhcr { .. }) { frames = json!(r.frames); }
                }
            }
            row[name] = json!({"throughput": r3(mean(&th)), "deadlocks": dl, "collisions": col});
        }
        println!("  n={na}: {row}");
        lrows.push(row);
    }
    write(out, "lifelong", &json!({"steps": steps, "rows": lrows, "curves": lcurves, "frames": frames}));
    // ---------------- E8 multi-objective Pareto ----------------
    println!("E8 bi-objective Pareto paths");
    let mut rng = Rng::new(88);
    let mut best_front: Option<(u32, u32, Vec<pareto::ParetoPoint>, usize)> = None;
    let mut sizes = Vec::new();
    for _ in 0..80 {
        let p = rng.sample(big, 2);
        let (f, lab) = pareto::pareto_front(&g, p[0], p[1], 200_000);
        sizes.push(f.len() as f64);
        if best_front.as_ref().map_or(true, |b| f.len() > b.2.len()) {
            best_front = Some((p[0], p[1], f, lab));
        }
    }
    let (ps, pt, front, lab) = best_front.unwrap();
    println!("  largest front: {} points ({} labels), mean front size {:.2}", front.len(), lab, mean(&sizes));
    write(out, "pareto", &json!({"start": ps, "goal": pt, "labels": lab, "mean_front": r3(mean(&sizes)),
        "max_front": front.len(), "pairs": sizes.len(),
        "single_obj_share": r3(sizes.iter().filter(|&&x| x <= 1.0).count() as f64 / sizes.len() as f64),
        "front": front.iter().map(|p| json!({"f1": r3(p.f1), "f2": r3(p.f2), "supported": p.supported, "path": p.path})).collect::<Vec<_>>()}));

    // ---------------- E9 metaheuristic vs exact ----------------
    println!("E9 simulated annealing vs Hungarian");
    let mut rng = Rng::new(99);
    let mut sa_rows = Vec::new();
    let mut sa_curve = Value::Null;
    for &na in &[10usize, 20, 40, 80] {
        let mut gaps = vec![];
        let mut gaps_short = vec![];
        for k in 0..10 {
            let robots = rng.sample(big, na);
            let tasks = rng.sample(big, na);
            let a: Vec<Vec<f64>> = robots.iter().map(|&r| {
                let d = util::dijkstra_all(&g, r, false);
                tasks.iter().map(|&t| d[t as usize]).collect()
            }).collect();
            let opt = hungarian(&a).cost;
            let iters = 2000 * na;
            let r = sa::anneal(&a, iters, 50.0, 0.05, k);
            let rs = sa::anneal(&a, iters / 20, 50.0, 0.05, k);
            gaps.push(r.cost / opt - 1.0);
            gaps_short.push(rs.cost / opt - 1.0);
            if na == 40 && k == 0 {
                sa_curve = json!({"opt": opt, "greedy": greedy(&a).cost,
                    "curve": r.curve.iter().map(|&(i, c)| json!([i, r3(c)])).collect::<Vec<_>>()});
            }
        }
        sa_rows.push(json!({"n": na, "gap": r3(mean(&gaps) * 100.0), "gap_short": r3(mean(&gaps_short) * 100.0),
            "exact_hits": gaps.iter().filter(|&&x| x < 1e-9).count()}));
    }
    write(out, "sa", &json!({"rows": sa_rows, "curve": sa_curve}));

    // ---------------- E10 theory: bottlenecks & queueing bound ----------------
    println!("E10 theory: betweenness & Little's law");
    let eb = theory::edge_betweenness(&g, big);
    let ed = theory::mean_hop_distance(&g, big);
    let lf: Value = serde_json::from_str(&std::fs::read_to_string(format!("{out}/lifelong.json")).unwrap()).unwrap();
    let hy: Value = serde_json::from_str(&std::fs::read_to_string(format!("{out}/hybrid.json")).unwrap()).unwrap();
    let pen: Vec<f64> = hy["curve"]["penalty"].as_array().unwrap().iter().map(|x| x.as_f64().unwrap_or(0.0)).collect();
    // 学到的拥堵价格 与 结构介数 的 Spearman 秩相关（仅最大分量内的边）
    let ids: Vec<usize> = (0..g.edges.len()).filter(|&e| comp[g.edges[e].src as usize] == 0 && comp[g.edges[e].dst as usize] == 0).collect();
    let rank = |v: Vec<f64>| -> Vec<f64> {
        let mut idx: Vec<usize> = (0..v.len()).collect();
        idx.sort_by(|&a, &b| v[a].total_cmp(&v[b]));
        let mut r = vec![0.0; v.len()];
        let mut i = 0;
        while i < idx.len() {
            let mut j = i;
            while j + 1 < idx.len() && v[idx[j + 1]] == v[idx[i]] { j += 1; }
            for k in i..=j { r[idx[k]] = (i + j) as f64 / 2.0; }
            i = j + 1;
        }
        r
    };
    let ra = rank(ids.iter().map(|&e| eb[e]).collect());
    let rb = rank(ids.iter().map(|&e| pen[e]).collect());
    let (ma, mb) = (mean(&ra), mean(&rb));
    let cov: f64 = ra.iter().zip(&rb).map(|(a, b)| (a - ma) * (b - mb)).sum();
    let va: f64 = ra.iter().map(|a| (a - ma).powi(2)).sum();
    let vb: f64 = rb.iter().map(|b| (b - mb).powi(2)).sum();
    let spearman = cov / (va * vb).sqrt();
    let mut top: Vec<usize> = ids.clone();
    top.sort_by(|&a, &b| eb[b].total_cmp(&eb[a]));
    let pairs = (big.len() * (big.len() - 1)) as f64;
    println!("  E[d]={ed:.2} hops, spearman(betweenness, learned penalty)={spearman:.3}");
    write(out, "theory", &json!({"mean_hops": r3(ed), "spearman": r3(spearman),
        "betweenness": eb.iter().map(|&x| r3(x / pairs)).collect::<Vec<_>>(),
        "top_edges": top[..15].iter().map(|&e| json!({"e": e, "b": r3(eb[e] / pairs), "src": g.labels[g.edges[e].src as usize], "dst": g.labels[g.edges[e].dst as usize]})).collect::<Vec<_>>(),
        "little": lf["rows"].as_array().unwrap().iter().map(|r| {
            let n = r["n"].as_f64().unwrap();
            json!({"n": n, "bound": r3(n / ed), "rhcr": r["RHCR (w=10,h=5)"]["throughput"]})
        }).collect::<Vec<_>>()}));
    println!("done");
}
